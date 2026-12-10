import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { TextField } from "../../components/ui/TextField";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { useToastStore } from "../../store/toastStore";
import {
  FRASE_MINIMA_CP,
  TEXTO_BACKUP_DOIS_COMPUTADORES,
  TEXTO_BACKUP_SEM_RECUPERACAO,
  validarFraseDoBackup,
} from "./fraseDoBackup";

/**
 * U-01 — "Fazer backup da identidade" (`backend-v2.md` §5.5, `identity.export`).
 *
 * A frase vai no argumento do comando e o arquivo nunca cruza o IPC-R: o main mostra a caixa
 * nativa de §15.3, depois o diálogo de salvar, e grava os bytes (§13.3 r. 5). Daqui só sai a
 * frase, e só volta `{}`. Cancelar qualquer uma das duas caixas do sistema é `E_CANCELLED` e
 * não merece aviso: a pessoa sabe que desistiu.
 */
export function BackupDaIdentidadeModal({ onClose }: { onClose: () => void }) {
  const showToast = useToastStore((s) => s.showToast);
  const [frase, setFrase] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState<ReturnType<typeof validarFraseDoBackup>>();
  const [recusa, setRecusa] = useState<string | undefined>();
  const [salvando, setSalvando] = useState(false);

  async function salvar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (salvando) return;
    const invalida = validarFraseDoBackup(frase, confirmacao);
    setErro(invalida);
    if (invalida !== undefined) return;
    setRecusa(undefined);
    setSalvando(true);
    try {
      await api.identityExport(frase);
      showToast("Backup da identidade salvo", "success");
      onClose();
    } catch (e) {
      const code = codigoDoErro(e);
      if (code !== "E_CANCELLED") setRecusa(motivoDaRecusa(code));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Fazer backup da identidade" size="sm">
      <form className="flex flex-col gap-4" onSubmit={(e) => void salvar(e)}>
        <p className="text-body text-text-secondary">
          O backup é um arquivo cifrado pela frase secreta que você escolher
          agora. Ele traz a identidade e as comunidades dela — e, das que você
          hospeda, o que é preciso para continuar hospedando.
        </p>
        <TextField
          label="Frase secreta"
          type="password"
          value={frase}
          onChange={(v) => {
            setFrase(v);
            if (erro?.campo === "frase") setErro(undefined);
          }}
          error={erro?.campo === "frase" ? erro.mensagem : undefined}
          hint={`Pelo menos ${FRASE_MINIMA_CP} caracteres. Uma frase longa vale mais que símbolos.`}
          autoComplete="new-password"
          autoFocus
        />
        <TextField
          label="Repita a frase secreta"
          type="password"
          value={confirmacao}
          onChange={(v) => {
            setConfirmacao(v);
            if (erro?.campo === "confirmacao") setErro(undefined);
          }}
          error={erro?.campo === "confirmacao" ? erro.mensagem : undefined}
          autoComplete="new-password"
        />
        <p className="text-meta text-text-secondary">{TEXTO_BACKUP_SEM_RECUPERACAO}</p>
        <p className="text-meta text-text-secondary">{TEXTO_BACKUP_DOIS_COMPUTADORES}</p>
        {recusa !== undefined && (
          <p role="alert" className="text-meta text-feedback-danger">
            {recusa}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={salvando}>
            Salvar backup
          </Button>
        </div>
      </form>
    </Modal>
  );
}
