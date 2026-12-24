import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import type { Message } from "../../domain/types";
import { CampoDeMensagem } from "./CampoDeMensagem";
import { LinhaDeLimite } from "./LinhaDeLimite";
import { conteudoDaMensagem, restamPertoDoLimite } from "./edicaoDoCampo";

export interface MessageEditorProps {
  /** Do canal ou da conversa direta: o editor só lê o texto. */
  message: Pick<Message, "content">;
  /** Por que não dá para salvar agora. O texto fica no editor até poder. */
  parado?: string | undefined;
  /** A edição está sendo escrita: nada muda no campo até a resposta. */
  salvando?: boolean;
  onCancel: () => void;
  onSave: (content: string) => void;
}

/**
 * Edição inline da própria mensagem (§9, 2.1 · §13), no mesmo campo em que ela foi escrita:
 * mesmas teclas, mesmo teto de altura, mesmo limite.
 *
 * `Enter` salva, `Esc` cancela, `Shift+Enter` quebra linha. Esvaziar não
 * salva: mensagem vazia se resolve com "Apagar", não editando para nada
 * (§13) — por isso o botão fica desabilitado em vez de apagar por engano.
 */
export function MessageEditor({ message, parado, salvando = false, onCancel, onSave }: MessageEditorProps) {
  const [value, setValue] = useState(message.content);
  /**
   * O texto sobre o qual esta edição começou. O editor NÃO se sincroniza sozinho
   * com a prop — apagar o que a pessoa está digitando seria pior —, mas também não
   * pode fingir que nada mudou: salvar por cima de uma versão mais nova apaga a
   * edição alheia sem ninguém ver (§13, U-19: editar não some com o anterior, mas
   * a interface não pode esconder que houve outro).
   */
  const [base, setBase] = useState(message.content);
  const desatualizado = message.content !== base;
  const raiz = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    campo.current?.focus();
    // O foco só traz o campo: no pé da lista, a linha de salvar e cancelar ficava escondida.
    raiz.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  function adotarTextoNovo() {
    setValue(message.content);
    setBase(message.content);
    campo.current?.focus();
  }

  const conteudo = conteudoDaMensagem(value);
  const restam = restamPertoDoLimite(conteudo);
  const passou = restam !== null && restam < 0;
  const valid = conteudo !== "" && !passou && parado === undefined && !salvando;

  function save() {
    if (!valid) return;
    // Sem mudança não há edição: salvar marcava "(editado)" numa mensagem igual.
    if (conteudo === message.content) onCancel();
    else onSave(conteudo);
  }

  return (
    // As margens de rolagem deixam à vista o nome de quem escreveu, em cima, e um respiro embaixo.
    <div ref={raiz} className="mt-1 scroll-mt-12 scroll-mb-2">
      <div
        className={cn(
          "composer-box flex rounded-lg border border-border-default bg-surface-elevated px-1",
          "focus-within:border-accent-default focus-within:ring-2 focus-within:ring-accent-muted-bg",
        )}
      >
        <CampoDeMensagem
          campo={campo}
          rotulo="Editar mensagem"
          valor={value}
          onMudar={setValue}
          onConfirmar={save}
          onTecla={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            if (!salvando) onCancel();
          }}
          invalido={passou}
          soLeitura={salvando}
        />
      </div>
      {desatualizado && (
        <p className="mt-1 flex flex-wrap items-center gap-1 text-meta text-feedback-warning">
          Esta mensagem mudou enquanto você editava.
          <button
            type="button"
            onClick={adotarTextoNovo}
            className="underline underline-offset-2 hover:text-text-primary"
          >
            Ver o texto novo
          </button>
        </p>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-text-tertiary">
        <span>
          <button
            type="button"
            onClick={onCancel}
            disabled={salvando}
            className={cn("underline underline-offset-2", salvando ? "text-text-disabled" : "hover:text-text-primary")}
          >
            Esc para cancelar
          </button>
          {" · "}
          <button
            type="button"
            onClick={save}
            disabled={!valid}
            className={cn(
              "underline underline-offset-2",
              valid ? "hover:text-text-primary" : "text-text-disabled",
            )}
          >
            Enter para salvar
          </button>
        </span>
        {parado !== undefined && <span role="status">{parado}</span>}
        {restam !== null && <LinhaDeLimite restam={restam} acao="salvar" />}
      </div>
    </div>
  );
}
