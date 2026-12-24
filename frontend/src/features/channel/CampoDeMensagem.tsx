import { useLayoutEffect, useRef } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { cn } from "../../lib/cn";
import { aplicarMarca } from "./edicaoDoCampo";
import type { Marca } from "./edicaoDoCampo";

const ATALHOS: Record<string, Marca> = { b: "**", i: "*", e: "`" };

export interface CampoDeMensagemProps {
  campo: RefObject<HTMLTextAreaElement | null>;
  /** Nome acessível. */
  rotulo: string;
  dica?: string | undefined;
  valor: string;
  onMudar: (texto: string, cursor: number) => void;
  /** `Enter` sem `Shift`. */
  onConfirmar: () => void;
  /** Vem antes das teclas do campo; consumir a tecla é chamar `preventDefault`. */
  onTecla?: ((event: KeyboardEvent<HTMLTextAreaElement>) => void) | undefined;
  /** O cursor andou, com ou sem texto novo. */
  onCursor?: ((texto: string, cursor: number) => void) | undefined;
  onSair?: (() => void) | undefined;
  /** A lista aberta junto do campo e a opção marcada nela. O foco fica no campo. */
  lista?: { id: string; marcada: string } | undefined;
  /** O texto em pedaços; os marcados ganham fundo (as menções confirmadas de §9 2.1.1). */
  realces?: ReadonlyArray<{ text: string; isMention: boolean }> | undefined;
  desabilitado?: boolean | undefined;
  /** O texto está sendo escrito: não muda, e o foco continua nele (desabilitar o tiraria daqui). */
  soLeitura?: boolean | undefined;
  /** O texto não pode ser enviado como está (passou do limite). */
  invalido?: boolean | undefined;
  /** É o campo da caixa, que a tela procura para escrever no canal. O do editor não é. */
  daCaixa?: boolean | undefined;
}

/**
 * O campo de escrever mensagem: o da caixa e o do editor no lugar, com as mesmas teclas.
 *
 * O textarea é nativo, cresce até 40% da janela e depois rola. O realce das menções mora num
 * espelho alinhado atrás dele: é o que permite o token visual de §9 2.1.1 sem trocar o campo por
 * um `contenteditable`, que quebraria seleção, desfazer e IME.
 */
export function CampoDeMensagem({
  campo,
  rotulo,
  dica,
  valor,
  onMudar,
  onConfirmar,
  onTecla,
  onCursor,
  onSair,
  lista,
  realces,
  desabilitado = false,
  soLeitura = false,
  invalido = false,
  daCaixa = false,
}: CampoDeMensagemProps) {
  // Voltar a um rascunho, ou abrir uma edição, continua de onde o texto acaba. O navegador
  // deixa o cursor no começo de um campo que já nasce preenchido.
  useLayoutEffect(() => {
    const el = campo.current;
    if (!el || el.value === "") return;
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
  }, [campo]);

  const espelho = useRef<HTMLDivElement>(null);
  const comRealce = realces?.some((r) => r.isMention) === true;

  // O espelho nasce com a primeira menção, e o campo pode já estar rolado.
  useLayoutEffect(() => {
    if (espelho.current && campo.current) espelho.current.scrollTop = campo.current.scrollTop;
  });

  function aoTeclar(event: KeyboardEvent<HTMLTextAreaElement>) {
    // O Enter que confirma um acento ou uma palavra do IME não é o Enter que envia.
    if (event.nativeEvent.isComposing) return;
    onTecla?.(event);
    if (event.defaultPrevented) return;

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onConfirmar();
      return;
    }
    const marca = ATALHOS[event.key.toLowerCase()];
    if (marca && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      aplicarMarca(event.currentTarget, marca);
    }
  }

  return (
    <div className="relative min-w-0 flex-1 @max-[560px]:order-first @max-[560px]:basis-full">
      {comRealce && (
        <div
          ref={espelho}
          aria-hidden="true"
          className="composer-mirror pointer-events-none absolute inset-0 overflow-hidden px-2 py-2 text-body whitespace-pre-wrap text-transparent"
        >
          {realces.map((pedaco, i) =>
            pedaco.isMention ? (
              <span key={i} className="rounded-sm bg-accent-muted-bg">
                {pedaco.text}
              </span>
            ) : (
              pedaco.text
            ),
          )}
          {/* Quebra final sem letra depois não gera linha no espelho, e gera no campo. */}
          {"\u200b"}
        </div>
      )}

      <textarea
        ref={campo}
        data-compositor={daCaixa ? "" : undefined}
        rows={1}
        value={valor}
        placeholder={dica}
        aria-label={rotulo}
        aria-invalid={invalido || undefined}
        aria-autocomplete={lista && "list"}
        aria-controls={lista?.id}
        aria-activedescendant={lista?.marcada}
        disabled={desabilitado}
        readOnly={soLeitura}
        onChange={(event) => onMudar(event.target.value, event.target.selectionStart)}
        onKeyDown={aoTeclar}
        onKeyUp={(event) => onCursor?.(event.currentTarget.value, event.currentTarget.selectionStart)}
        onClick={(event) => onCursor?.(event.currentTarget.value, event.currentTarget.selectionStart)}
        onBlur={onSair}
        onScroll={(event) => {
          if (espelho.current) espelho.current.scrollTop = event.currentTarget.scrollTop;
        }}
        className={cn(
          "composer-input relative block w-full resize-none bg-transparent px-2 py-2",
          "text-body text-text-primary outline-none placeholder:text-text-tertiary",
          "disabled:cursor-not-allowed",
        )}
      />
    </div>
  );
}
