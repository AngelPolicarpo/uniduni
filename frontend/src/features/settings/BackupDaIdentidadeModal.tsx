import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { Button } from "../../components/ui/Button";
import { Checkbox } from "../../components/ui/Checkbox";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { TextField } from "../../components/ui/TextField";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { useCommunityStore } from "../../store/communityStore";
import { useSettingsStore } from "../../store/settingsStore";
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
  const [mostrar, setMostrar] = useState(false);
  const [erro, setErro] = useState<ReturnType<typeof validarFraseDoBackup>>();
  const [recusa, setRecusa] = useState<string | undefined>();
  const [salvando, setSalvando] = useState(false);
  const campoDaFrase = useRef<HTMLInputElement>(null);
  const campoDaConfirmacao = useRef<HTMLInputElement>(null);

  async function salvar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (salvando) return;
    const invalida = validarFraseDoBackup(frase, confirmacao);
    setErro(invalida);
    if (invalida !== undefined) {
      (invalida.campo === "frase" ? campoDaFrase : campoDaConfirmacao).current?.focus();
      return;
    }
    setRecusa(undefined);
    setSalvando(true);
    // As do momento do pedido: é o que o arquivo leva, mesmo que outra chegue antes de ele sair.
    const comunidades = [...useCommunityStore.getState().joinedCommunityIds];
    try {
      await api.identityExport(frase);
      useSettingsStore.getState().registrarBackup(comunidades);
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
    <Modal
      open
      onClose={onClose}
      guardClose={() => !salvando}
      title="Fazer backup da identidade"
      size="md"
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => void salvar(e)}>
        <p className="text-body text-text-secondary">
          O arquivo leva sua identidade e as comunidades em que você está hoje. Só esta frase
          secreta o abre.
        </p>
        <TextField
          ref={campoDaFrase}
          label="Frase secreta"
          type={mostrar ? "text" : "password"}
          value={frase}
          onChange={(v) => {
            setFrase(v);
            if (erro?.campo === "frase") setErro(undefined);
          }}
          error={erro?.campo === "frase" ? erro.mensagem : undefined}
          hint={`Pelo menos ${FRASE_MINIMA_CP} caracteres. Uma frase longa vale mais que símbolos.`}
          autoComplete="new-password"
          spellCheck={false}
          disabled={salvando}
          autoFocus
        />
        <TextField
          ref={campoDaConfirmacao}
          label="Repita a frase secreta"
          type={mostrar ? "text" : "password"}
          value={confirmacao}
          onChange={(v) => {
            setConfirmacao(v);
            if (erro?.campo === "confirmacao") setErro(undefined);
          }}
          error={erro?.campo === "confirmacao" ? erro.mensagem : undefined}
          autoComplete="new-password"
          spellCheck={false}
          disabled={salvando}
        />
        <Checkbox checked={mostrar} onChange={setMostrar} label="Mostrar a frase" className="self-start" />
        <div className="flex flex-col gap-2 text-meta text-text-secondary">
          <p>{TEXTO_BACKUP_SEM_RECUPERACAO}</p>
          <p>{TEXTO_BACKUP_DOIS_COMPUTADORES}</p>
        </div>
        {recusa !== undefined && (
          <p role="alert" className="text-meta text-feedback-danger">
            {recusa}
          </p>
        )}
        <AcoesDoModal className="mt-2">
          <Button variant="secondary" disabled={salvando} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={salvando}>
            Salvar backup
          </Button>
        </AcoesDoModal>
      </form>
    </Modal>
  );
}
