import { useEffect, useRef, useState } from "react";
import { carregarMensagens } from "./dm";
import { carregarMensagensAnteriores, sincronizarMensagens } from "./sincronizacao";
import { useDmStore } from "../store/dmStore";
import { trechoDaTela, useMessageStore } from "../store/messageStore";
import { useToastStore } from "../store/toastStore";
import { useUiStore } from "../store/uiStore";

/**
 * Quantas páginas (de 50) se trazem atrás de uma mensagem antiga antes de desistir. O canal
 * desenha tudo o que tem: com 500 mensagens a janela responde logo, com 1000 ela engasga.
 */
const PAGINAS_NO_MAXIMO = 10;

interface OpcoesDaIda {
  ainda?: () => boolean;
  aoChegar?: () => void;
}

function mensagemCarregada(channelId: string, messageId: string): boolean {
  const { remoteMessages, paginaPorCanal } = useMessageStore.getState();
  const naTela = trechoDaTela(remoteMessages[channelId] ?? [], paginaPorCanal[channelId]);
  return naTela.some((m) => m.id === messageId);
}

/**
 * Leva o canal até a mensagem e a destaca, trazendo antes as páginas que faltarem. A busca, as
 * fixadas e o link enxergam todo o histórico, e o canal só as 50 mais novas: sem isto, escolher
 * uma mensagem antiga abria o canal no fim e mandava rolar para cima até achar.
 *
 * `ainda` diz se quem pediu continua querendo. `aoChegar` roda junto do destaque, para fechar o
 * que estiver por cima no mesmo quadro: o foco vai para a mensagem, e um diálogo aberto o seguraria.
 */
export async function irAteMensagem(
  alvo: { communityId: string; channelId: string; messageId: string },
  { ainda = () => true, aoChegar }: OpcoesDaIda = {},
): Promise<void> {
  const { communityId, channelId, messageId } = alvo;
  if (!mensagemCarregada(channelId, messageId)) {
    const pagina = () => useMessageStore.getState().paginaPorCanal[channelId];
    // Com um trecho mais novo à espera, ela pode estar nele ou no meio: procura a partir dele.
    useMessageStore.getState().irParaAPaginaNova(channelId);
    if (pagina()?.estado !== "ok") {
      await sincronizarMensagens(communityId, channelId);
      // Com a primeira leitura já a caminho (o link para o canal que abriu com o aplicativo), a
      // chamada volta na hora: sem esperar por ela, a mensagem passava por “antiga demais”.
      while (ainda() && pagina() === undefined) await new Promise((r) => setTimeout(r, 50));
    }
    const anteriores = () => {
      const p = pagina();
      return p?.estado === "ok" ? p.anteriores : undefined;
    };
    for (let i = 0; i < PAGINAS_NO_MAXIMO && ainda() && !mensagemCarregada(channelId, messageId); i += 1) {
      const atual = pagina();
      if (atual?.estado !== "ok" || !atual.temMais) break;
      await carregarMensagensAnteriores(communityId, channelId);
      // O canal aberto pode estar trazendo a mesma página pela rolagem, e aí a chamada volta vazia.
      while (ainda() && anteriores() === "carregando") await new Promise((r) => setTimeout(r, 50));
      if (anteriores() === "falhou") break;
    }
    if (!ainda()) return;
  }
  aoChegar?.();
  useUiStore.getState().highlightMessage(messageId);
}

/**
 * A mesma ida na conversa direta (U-33). O núcleo só aceita resposta a uma mensagem que existe
 * (RD-8, §31.7.4): a citada que não apareceu está além do limite, ou numa página que falhou.
 */
async function irAteMensagemDireta(
  { conversationId, messageId }: { conversationId: string; messageId: string },
  { ainda = () => true, aoChegar }: OpcoesDaIda = {},
): Promise<void> {
  const conversa = () => useDmStore.getState().porConversa[conversationId];
  const carregada = () => conversa()?.mensagens.some((m) => m.id === messageId) === true;
  let veio = true;
  for (let i = 0; i < PAGINAS_NO_MAXIMO && veio && ainda() && !carregada() && conversa()?.temMais; i += 1) {
    veio = await carregarMensagens(conversationId, conversa()?.cursorAnterior);
  }
  if (!ainda()) return;
  aoChegar?.();
  if (carregada()) return useUiStore.getState().highlightMessage(messageId);
  const { showToast } = useToastStore.getState();
  if (veio) showToast("A mensagem é antiga demais para abrir direto. Role para cima até chegar nela.", "warning");
  else showToast("Não foi possível ir até a mensagem. Tente de novo.", "error");
}

/**
 * Quem pediu a última ida desiste dela quando outra é pedida em qualquer lugar da tela. Cada citação
 * do canal tem a sua: sem isto, dois cliques seguidos levavam à segunda e depois de volta à primeira.
 */
let desistirDaUltima = (): void => {};

/** A ida pedida por um botão da tela: `indoPara` é a mensagem que ainda está vindo. */
function useIda<Alvo extends { messageId: string }>(irAte: (alvo: Alvo, opcoes: OpcoesDaIda) => Promise<void>) {
  const vez = useRef(0);
  const [indoPara, setIndoPara] = useState<string | null>(null);

  function desistir() {
    vez.current += 1;
    setIndoPara(null);
  }

  function ir(alvo: Alvo, aoChegar?: () => void) {
    desistirDaUltima();
    desistirDaUltima = desistir;
    const minha = (vez.current += 1);
    setIndoPara(alvo.messageId);
    void irAte(alvo, {
      ainda: () => minha === vez.current,
      aoChegar: () => {
        setIndoPara(null);
        aoChegar?.();
      },
    });
  }

  // Quem pediu saiu da tela: trocou de canal ou de conversa, fechou o painel.
  useEffect(() => () => void (vez.current += 1), []);

  return { indoPara, ir, desistir };
}

export const useIrAteMensagem = () => useIda(irAteMensagem);
export const useIrAteMensagemDireta = () => useIda(irAteMensagemDireta);
