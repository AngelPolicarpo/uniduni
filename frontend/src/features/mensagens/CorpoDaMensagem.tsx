import { renderMarkdown } from "../../lib/markdown";
import { analisarMarkdown, convitesDosNos } from "../../live/markdown";
import { CartaoDeConvite } from "../invites/CartaoDeConvite";

const SEM_MENCOES: string[] = [];
/** Uma mensagem só de links não pode empurrar a conversa para fora da tela. */
const MAX_CONVITES = 3;

export interface CorpoDaMensagemProps {
  texto: string;
  /** Os textos que viram pill ("@Ana Torres"); não há menção na conversa direta (U-33). */
  mencoes?: string[];
  editada: boolean;
}

/**
 * Corpo da mensagem (§9, 2.1) — markdown básico renderizado só depois do
 * envio (§11, C9: sem preview WYSIWYG no composer), menções em pill
 * `accent-muted-bg` (§5.3) e o rótulo "(editado)" fechando o texto inline.
 *
 * O container é `div`, não `p`: bloco de código é `<pre>`, que não pode
 * viver dentro de parágrafo.
 *
 * Convite ganha um cartão embaixo. Quando a mensagem é só o link, o cartão fica no lugar dele.
 */
export function CorpoDaMensagem({ texto, mencoes = SEM_MENCOES, editada }: CorpoDaMensagemProps) {
  const nos = analisarMarkdown(texto, mencoes);
  const convites = convitesDosNos(nos);
  // Pelo rótulo: em `[entra aí](uniduni://…)` o texto é de quem escreveu, e fica.
  const soConvite = nos.some((no) => no.t === "convite" && no.rotulo === texto.trim());

  return (
    <>
      {(!soConvite || editada) && (
        <div className="text-message wrap-anywhere whitespace-pre-wrap text-text-primary">
          {!soConvite && renderMarkdown(nos)}
          {editada && (
            <span className="ml-1 align-baseline text-caption text-text-tertiary">
              (editado)
            </span>
          )}
        </div>
      )}
      {convites.slice(0, MAX_CONVITES).map((codigo) => (
        <CartaoDeConvite key={codigo} codigo={codigo} />
      ))}
    </>
  );
}
