import { useEffect, useState } from "react";
import { useUiStore } from "../../store/uiStore";
import { ConfirmarDescarte, type DescarteProps } from "./ConfirmarDescarte";

/**
 * A guarda de um diálogo com rascunho. `Esc`, scrim, ✕ e Cancelar passam todos por aqui, e
 * enquanto a escrita está no ar nenhum deles fecha: a resposta apareceria para ninguém. Um link
 * aberto de fora também espera: ele fecharia o diálogo, com o rascunho junto.
 */
export function useDescarte({
  sujo,
  ocupado = false,
  fechar,
  ...pergunta
}: Pick<DescarteProps, "titulo" | "texto" | "acao"> & {
  sujo: boolean;
  ocupado?: boolean;
  fechar: () => void;
}) {
  const [perguntando, setPerguntando] = useState(false);
  // O que havia por salvar foi salvo, ou sumiu, com a pergunta aberta: ela não tem mais assunto.
  if (perguntando && !sujo) setPerguntando(false);

  const guardado = sujo || ocupado;
  const guardarRascunho = useUiStore((state) => state.guardarRascunho);
  useEffect(() => (guardado ? guardarRascunho() : undefined), [guardado, guardarRascunho]);
  const ficarNaTela = useUiStore((state) => state.ficarNaTela);
  const porUmLink = useUiStore((state) => state.telaPedida !== null) && sujo && !ocupado;

  function guardClose(): boolean {
    if (ocupado) return false;
    if (!sujo) return true;
    setPerguntando(true);
    return false;
  }

  return {
    guardClose,
    /** Para o "Cancelar", que não passa pelo fechamento do `Modal`. */
    cancelar: () => {
      if (guardClose()) fechar();
    },
    confirmacao: perguntando || porUmLink ? (
      <ConfirmarDescarte
        {...pergunta}
        texto={porUmLink ? <>{pergunta.texto} O link que você abriu fecha esta janela.</> : pergunta.texto}
        onContinuar={() => {
          setPerguntando(false);
          ficarNaTela();
        }}
        onDescartar={fechar}
      />
    ) : null,
  };
}
