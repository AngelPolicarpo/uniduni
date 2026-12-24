"""Valida o AppX que será enviado ao Partner Center, sem instalar ou executar o pacote."""
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
from zipfile import ZipFile


def conferir(ok, motivo):
    if not ok:
        raise SystemExit(motivo)


app = Path(__file__).resolve().parents[2] / "app"
versao = json.loads((app / "package.json").read_text(encoding="utf-8"))["version"]
pacote = Path(sys.argv[1]) if len(sys.argv) > 1 else app / f"release/store/Uniduni-{versao}-store-x64.appx"
with ZipFile(pacote) as arquivo:
    conferir(arquivo.testzip() is None, "AppX corrompido")
    manifesto = ET.fromstring(arquivo.read("AppxManifest.xml"))
    identidade = manifesto.find("{*}Identity")
    for campo, valor in {
        "Name": "Uniduni.Uniduni",
        "Publisher": "CN=943B6F63-03A2-4237-8F64-F998A300A823",
        "Version": f"{versao}.0",
        "ProcessorArchitecture": "x64",
    }.items():
        conferir(identidade.get(campo) == valor, f"{campo} inesperado no manifesto")
    conferir(manifesto.findtext("{*}Properties/{*}PublisherDisplayName") == "Uniduni", "Editor incorreto")
    for esquema in ("uniduni", "comunidadep2p"):  # o segundo abre os links de até a 1.7.0
        conferir(manifesto.find(f".//{{*}}Protocol[@Name='{esquema}']") is not None, f"Protocolo {esquema} ausente")
    conferir(manifesto.find(".//{*}Capability[@Name='runFullTrust']") is not None, "Falta runFullTrust")
    exe = manifesto.find(".//{*}Application").get("Executable").replace("\\", "/")
    nomes = set(arquivo.namelist())
    for nome in (exe, "app/resources/app.asar", "AppxBlockMap.xml"):
        conferir(nome in nomes, f"Falta {nome}")
    conferir("app/resources/app-update.yml" not in nomes, "O pacote contém configuração do updater do GitHub")
    for logo in (app / "store/appx").glob("*.png"):
        conferir(arquivo.read("assets/" + logo.name) == logo.read_bytes(), f"Logo incorreto em {logo.name}")
    for modulo in ("better-sqlite3", "rocksdb-native", "sodium-native", "udx-native", "fs-native-extensions"):
        conferir(any(f"/{modulo}/prebuilds/win32-x64" in n and n.endswith(".node") for n in nomes),
                 f"Binário x64 ausente em {modulo}")

with pacote.open("rb") as f:
    print(pacote.name, hashlib.file_digest(f, "sha256").hexdigest())
