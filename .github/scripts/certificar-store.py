"""Envia só atualizações do pacote x64. A primeira submissão e a liberação ficam no Partner Center."""
import json
from os import environ
from pathlib import Path
import re
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
from zipfile import ZipFile

SERVICO = "https://manage.devcenter.microsoft.com"
FAMILIA = "Uniduni.Uniduni_165dgh3yjwq5m"


def requisicao(url, metodo, dados=None, headers=None):
    try:
        with urlopen(Request(url, data=dados, headers=headers or {}, method=metodo), timeout=600) as resposta:
            return json.loads(resposta.read() or b"{}")
    except (HTTPError, URLError, TimeoutError) as erro:
        # A URL de upload contém uma assinatura temporária. Não a registre no log.
        raise SystemExit(f"Falha em {metodo} {urlsplit(url).hostname} ({getattr(erro, 'code', 'rede')}). "
                         "Confira o estado do envio no Partner Center antes de tentar de novo.") from None


def certificar(api, enviar_zip, pacote, versao):
    produto = api("GET", "")
    if produto.get("packageFamilyName") != FAMILIA:
        raise SystemExit("O ID da Store não corresponde ao Uniduni.")
    anterior = produto.get("lastPublishedApplicationSubmission")
    if not anterior or produto.get("pendingApplicationSubmission"):
        raise SystemExit("Falta a primeira publicação ou já existe um envio em andamento.")
    publicada = api("GET", "/submissions/" + anterior["id"])
    pacotes = publicada["applicationPackages"]
    if len(pacotes) != 1 or pacotes[0]["architecture"].lower() != "x64":
        raise SystemExit("A atualização automática só cobre um pacote x64.")
    if tuple(map(int, versao.split("."))) <= tuple(map(int, pacotes[0]["version"].split("."))):
        raise SystemExit("A versão precisa ser maior que a já publicada.")

    envio = api("POST", "/submissions")
    caminho = "/submissions/" + envio["id"]
    print("Rascunho criado no Partner Center", envio["id"])
    antigos = envio["applicationPackages"]
    if len(antigos) != 1 or antigos[0]["id"] != pacotes[0]["id"]:
        raise SystemExit("O pacote no rascunho mudou. Confira antes de prosseguir.")
    url = envio["fileUploadUrl"]
    destino = urlsplit(url)
    if destino.scheme != "https" or not (destino.hostname or "").endswith(".blob.core.windows.net"):
        raise SystemExit("Destino de upload inesperado.")
    envio["targetPublishMode"] = "Manual"
    antigos[0]["fileStatus"] = "PendingDelete"
    antigos.append({"fileName": pacote.name, "fileStatus": "PendingUpload",
                    "minimumDirectXVersion": "None", "minimumSystemRam": "None"})
    api("PUT", caminho, envio)
    enviar_zip(url, pacote)
    if api("GET", caminho).get("targetPublishMode") != "Manual":
        raise SystemExit("O Partner Center não confirmou a retenção manual. Certificação não solicitada.")
    api("POST", caminho + "/commit")
    print("Certificação solicitada. Aguarde a aprovação e libere a versão manualmente no Partner Center.")


def enviar_zip(url, pacote):
    with tempfile.TemporaryFile() as arquivo:
        with ZipFile(arquivo, "w") as zip_store:
            zip_store.write(pacote, pacote.name)
        tamanho = arquivo.tell()
        arquivo.seek(0)
        requisicao(url, "PUT", arquivo, {"Content-Length": str(tamanho), "Content-Type": "application/zip",
                                       "x-ms-blob-type": "BlockBlob", "x-ms-version": "2021-12-02"})


def main():
    versao = json.loads(Path("app/package.json").read_text(encoding="utf-8"))["version"]
    pacote = Path(f"app/release/store/Uniduni-{versao}-store-x64.appx")
    if environ.get("GITHUB_REF") != "refs/tags/v" + versao or not pacote.is_file():
        raise SystemExit("Tag ou pacote incompatível com a versão do app.")
    for chave in ("STORE_TENANT_ID", "STORE_CLIENT_ID", "STORE_CLIENT_SECRET", "STORE_PRODUCT_ID"):
        if not environ.get(chave):
            raise SystemExit(f"Falta configurar {chave}.")
    produto = environ["STORE_PRODUCT_ID"]
    if not re.fullmatch("[A-Za-z0-9]{12}", produto):
        raise SystemExit("Confira o ID da Store na identidade do produto.")
    token = requisicao(
        f"https://login.microsoftonline.com/{environ['STORE_TENANT_ID']}/oauth2/token", "POST",
        urlencode({"grant_type": "client_credentials", "resource": SERVICO,
                   "client_id": environ["STORE_CLIENT_ID"], "client_secret": environ["STORE_CLIENT_SECRET"]}).encode(),
    )["access_token"]

    def api(metodo, caminho, corpo=None):
        return requisicao(f"{SERVICO}/v1.0/my/applications/{produto}{caminho}", metodo,
                          json.dumps(corpo).encode() if corpo is not None else None,
                          {"Authorization": "Bearer " + token, "Content-Type": "application/json"})

    certificar(api, enviar_zip, pacote, versao + ".0")


if __name__ == "__main__":
    main()
