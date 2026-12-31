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

type ImagemColada = { fase: "colado"; imagem: File; nome: string; tamanho: number; enviando: boolean };
type Pronto = Arquivo & { fase: "pronto"; guardado: StagedAttachmentDto };
const LIMITE_COLAGEM = 32 * 1024 * 1024;

/** O anexo da PRÓXIMA mensagem (§13.2), da caixa do sistema aberta até ele poder sair. */
export type AnexoDoRascunho =
  | { fase: "escolhendo" }
  | ImagemColada
  | (Arquivo & { fase: "preparando" })
  /** `guardado` é o que o `blob.stage` devolveu: quem descreve o anexo é o núcleo, nunca a tela. */
  | Pronto
  | { fase: "recusado"; motivo: string };

/** Os códigos cuja frase comum fala de outra coisa: um campo, uma mudança que talvez tenha saído. */
const MOTIVOS: Record<string, string> = {
  E_IMAGE_INVALID: "Não foi possível ler a imagem colada. Tente copiar novamente ou use o clipe.",
  E_IMAGE_TOO_LARGE: "Para imagens acima de 32 MB, use o clipe.",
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

  /** A colagem fica no rascunho em memória até a pessoa enviar. */
  function colar(imagem: File) {
    const invalida = !/^(image\/(png|jpeg|gif|webp|avif))$/i.test(imagem.type) || !imagem.size;
    const erro = invalida ? "E_IMAGE_INVALID" : imagem.size > LIMITE_COLAGEM ? "E_IMAGE_TOO_LARGE" : null;
    setAnexo((antes) => {
      if (antes && antes.fase !== "recusado") return antes;
      if (erro) return { fase: "recusado", motivo: MOTIVOS[erro]! };
      return { fase: "colado", imagem, nome: "Imagem colada", tamanho: imagem.size, enviando: false };
    });
  }

  /** Se o anexo foi removido ou a conversa esquecida durante a gravação, abandona o envio. */
  async function prepararImagem(colada: ImagemColada): Promise<Pronto | null> {
    const emCurso = { ...colada, enviando: true };
    function trocar(antes: AnexoDoRascunho, depois: AnexoDoRascunho) {
      let trocou = false;
      setAnexo((atual) => {
        if (atual !== antes) return atual;
        trocou = true;
        return depois;
      });
      return trocou;
    }
    if (colada.enviando || !trocar(colada, emCurso)) return null;
    try {
      const { ticketId, attachment } = await api.fileStageImage(escopo, await colada.imagem.arrayBuffer());
      const pronto: Pronto = { fase: "pronto", ticketId, guardado: attachment, nome: attachment.name, tamanho: attachment.sizeBytes };
      return trocar(emCurso, pronto) ? pronto : null;
    } catch (e) {
      const code = codigoDoErro(e);
      trocar(emCurso, { fase: "recusado", motivo: MOTIVOS[code] ?? motivoDaRecusa(code) });
      return null;
    }
  }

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
    colar,
    prepararImagem,
    limpar: () => setAnexo(null),
    /** Depois do envio sai só o que foi: outro, escolhido enquanto ele ia, é da próxima. */
    limparEnviado: (enviado: AnexoDoRascunho | null) => setAnexo((atual) => (atual === enviado ? null : atual)),
  };
}
