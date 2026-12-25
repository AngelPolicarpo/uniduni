import { useCampoRascunho } from "../../store/rascunhos";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa, NOME_DE_ARQUIVO_RECUSADO } from "../../live/recusas";
import type { StagedAttachmentDto } from "../../ipc/dto";

interface Arquivo {
  ticketId: string;
  nome: string;
  tamanho: number;
}

/** O anexo da PRÓXIMA mensagem (§13.2), da caixa do sistema aberta até ele poder sair. */
export type AnexoDoRascunho =
  | { fase: "escolhendo" }
  | (Arquivo & { fase: "preparando" })
  /** `guardado` é o que o `blob.stage` devolveu: quem descreve o anexo é o núcleo, nunca a tela. */
  | (Arquivo & { fase: "pronto"; guardado: StagedAttachmentDto })
  | { fase: "recusado"; motivo: string };

/** Os códigos cuja frase comum fala de outra coisa: um campo, uma mudança que talvez tenha saído. */
const MOTIVOS: Record<string, string> = {
  E_VALIDATION: NOME_DE_ARQUIVO_RECUSADO,
  // §13.8 — sem cota por membro, é o desfecho normal de quem anexa um arquivo grande.
  E_STORAGE_FULL: "Sem espaço em disco para guardar este anexo.",
  E_CORE_RESTARTED: "O Uniduni reiniciou antes de guardar o anexo. Escolha o arquivo de novo.",
  // §31.14 (emenda de 2026-12-25) — só na conversa direta, depois de restaurar o backup: falta
  // saber o que a outra pessoa já tem dos anexos antigos, e quem diz é a versão nova dela.
  E_DM_FORKED: "Os anexos desta conversa voltam quando a outra pessoa se conectar com o Uniduni atualizado.",
};

/**
 * §13.2 — a caixa é do sistema e a cópia é do núcleo: o caminho do arquivo nunca chega aqui.
 * `escopo` é o `communityId`, ou o `conversationId` no mesmo lugar (§31.14).
 */
export function useAttachmentStaging(escopo: string, destino: string) {
  const [anexo, setAnexo] = useCampoRascunho(destino, "anexo");

  async function anexar() {
    if (anexo !== null && anexo.fase !== "recusado") return;
    let este: AnexoDoRascunho | null = { fase: "escolhendo" };
    setAnexo(este);
    /** Quem cancelou, já escolheu outro ou esqueceu a conversa não recebe este de volta. */
    const passarA = (proximo: AnexoDoRascunho | null) => {
      const antes = este;
      este = proximo;
      setAnexo((atual) => (atual === antes ? proximo : atual));
    };
    try {
      const { ticketId, name, sizeBytes } = await api.filePickForAttachment(escopo);
      const arquivo = { ticketId, nome: name, tamanho: sizeBytes };
      passarA({ fase: "preparando", ...arquivo });
      passarA({ fase: "pronto", ...arquivo, guardado: await api.blobStage(ticketId) });
    } catch (e) {
      const code = codigoDoErro(e);
      passarA(code === "E_CANCELLED" ? null : { fase: "recusado", motivo: MOTIVOS[code] ?? motivoDaRecusa(code) });
    }
  }

  return {
    anexo,
    anexar,
    limpar: () => setAnexo(null),
    /** Depois do envio sai só o que foi: outro, escolhido enquanto ele ia, é da próxima. */
    limparEnviado: (enviado: AnexoDoRascunho | null) => setAnexo((atual) => (atual === enviado ? null : atual)),
  };
}
