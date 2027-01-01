import { useEffect, useLayoutEffect, useRef } from "react";
import {
  selectFirstTextChannelId,
  useCommunityStore,
} from "../../store/communityStore";
import { usePendingInviteStore } from "../../store/inviteStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useUiStore } from "../../store/uiStore";
import { useVoiceStore } from "../../store/voiceStore";
import { escreveNoCampo } from "../../features/settings/nomeDaTecla";
import { chaveDoAlvo, deveRecolherAGrade } from "./recolhimentoDaVoz";

/**
 * Efeitos globais do shell (§8/§11/Épico 4). Ficam fora do componente porque
 * são ouvintes de janela e correções de estado, não desenho: separá-los deixa
 * o `AppShell` com a árvore que ele monta, e cada regra com um nome.
 */

/**
 * Convite guardado por `/invite/:code` ou por um deep link `join/` retoma o preview
 * automaticamente, sem exigir colar o código de novo (§11, A2 passo 3; §3.5 regra 3).
 *
 * **`useLayoutEffect`, e não `useEffect`.** Com o efeito comum, o shell pintava um quadro
 * inteiro antes de o modal existir: quem chega por convite sem nenhuma comunidade via o
 * Hub vazio piscar antes da prévia. O layout effect roda antes do paint, então a decisão
 * "há convite pendente" já vale no primeiro quadro.
 *
 * O código **inválido** também abre a tela: mapeá-lo para "não havia convite" mandava a
 * pessoa para o app comum sem nada dizer que o link que a trouxe não servia.
 */
export function usePendingInviteOverlay() {
  const pendingInviteCode = usePendingInviteStore(
    (state) => state.pendingInviteCode,
  );
  const pendingInviteInvalid = usePendingInviteStore(
    (state) => state.pendingInviteInvalid,
  );
  const overlay = useUiStore((state) => state.overlay);
  const openJoinCommunity = useUiStore((state) => state.openJoinCommunity);

  useLayoutEffect(() => {
    if ((pendingInviteCode || pendingInviteInvalid) && overlay === null)
      openJoinCommunity("link");
  }, [pendingInviteCode, pendingInviteInvalid, overlay, openJoinCommunity]);
}

/** Comunidade ativa some do rail (ou nunca existiu) → cai na primeira. */
export function useActiveCommunityFallback() {
  const joinedCommunityIds = useCommunityStore(
    (state) => state.joinedCommunityIds,
  );
  const activeCommunityId = useCommunityStore(
    (state) => state.activeCommunityId,
  );
  const setActiveCommunity = useCommunityStore(
    (state) => state.setActiveCommunity,
  );
  const setActiveChannel = useCommunityStore((state) => state.setActiveChannel);

  useEffect(() => {
    if (joinedCommunityIds.length === 0) return;
    if (activeCommunityId && joinedCommunityIds.includes(activeCommunityId))
      return;

    // O que estava aberto era da comunidade que saiu, e não vale para a próxima.
    const ui = useUiStore.getState();
    if (ui.overlay === "community-settings") ui.closeOverlay();
    ui.closeChannelDialog();

    const fallbackId = joinedCommunityIds[0];
    setActiveCommunity(fallbackId);
    const state = useCommunityStore.getState();
    if (!state.activeChannelByCommunity[fallbackId]) {
      const channelId = selectFirstTextChannelId(state, fallbackId);
      if (channelId) setActiveChannel(fallbackId, channelId);
    }
  }, [
    joinedCommunityIds,
    activeCommunityId,
    setActiveCommunity,
    setActiveChannel,
  ]);
}

function atalhoDeColar(e: KeyboardEvent) {
  return (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "v";
}

/**
 * Um clique no fundo deixa o teclado sem destino. Focar no keydown permite ao
 * navegador inserir a primeira letra normalmente, inclusive acentos, sem
 * reconstruir o texto, a seleção ou o histórico de desfazer.
 */
export function useFocoAoDigitar() {
  useEffect(() => {
    function digitar(e: KeyboardEvent) {
      if (e.defaultPrevented || e.target !== document.body || e.isComposing || e.repeat) return;
      if (!atalhoDeColar(e)) {
        if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== "Dead" && !/^\S$/u.test(e.key))) return;
        const { pttAtivo, pttTecla } = useSettingsStore.getState();
        if (pttAtivo && e.key.toLowerCase() === pttTecla.toLowerCase()) return;
      }
      const { overlay, rightPanel, searchScope } = useUiStore.getState();
      if (overlay || searchScope || (rightPanel && rightPanel.kind !== "thread")) return;
      if (document.querySelector('dialog[open], [role="menu"]') || window.getSelection()?.isCollapsed === false) return;
      const seletor = rightPanel ? "aside" : "section";
      const campo = document.querySelector<HTMLTextAreaElement>(`${seletor} textarea[data-compositor]:enabled`);
      if (!campo || campo.readOnly || campo.closest("[inert]") || !campo.getClientRects().length) return;
      campo.focus({ preventScroll: true });
    }
    window.addEventListener("keydown", digitar);
    return () => window.removeEventListener("keydown", digitar);
  }, []);
}

/** Com o foco num campo, o tempo de saber se Ctrl é fala ou o começo de um Ctrl+C. */
const ESPERA_DE_ATALHO_MS = 200;
const MODIFICADORA = /^(Control|Alt|Meta|Shift|AltGraph)$/;

function ehCampo(alvo: EventTarget | null): alvo is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  return alvo instanceof HTMLInputElement || alvo instanceof HTMLTextAreaElement || alvo instanceof HTMLSelectElement;
}

/** O campo em foco usa a tecla. O volume e a caixa de marcar também são `input`, mas não escrevem. */
function doCampo(alvo: EventTarget | null, tecla: string): boolean {
  if (!ehCampo(alvo) || !escreveNoCampo(tecla)) return false;
  return !(/^(range|checkbox|radio)$/.test(alvo.type) && /^\S$/u.test(tecla));
}

/**
 * Épico 4 — push-to-talk: com a preferência ligada, segurar a tecla abre o microfone e soltar
 * fecha. A tecla é relida a cada evento (mudou nas configurações, vale na hora). Num campo de
 * texto, a que escreve é do campo; a que não escreve (F2, Ctrl) vale também ali, ou quem digita
 * durante a chamada não conseguiria falar.
 */
export function usePushToTalk() {
  useEffect(() => {
    // Quem fecha é a tecla física que abriu: `key` muda com Shift e Caps Lock ("v" abre, "V"
    // solta), e o microfone ficava aberto sem a pessoa saber.
    let aberta: string | null = null;
    let espera: ReturnType<typeof setTimeout> | undefined;

    const largar = () => {
      clearTimeout(espera);
      espera = undefined;
      aberta = null;
    };
    const fechar = () => {
      largar();
      if (useSettingsStore.getState().pttAtivo) useVoiceStore.getState().aplicarPTT(false);
    };
    const abrir = () => {
      espera = undefined;
      useVoiceStore.getState().aplicarPTT(true);
    };
    const down = (event: KeyboardEvent) => {
      const { pttAtivo, pttTecla } = useSettingsStore.getState();
      if (!pttAtivo || event.repeat) return;
      // Outra tecla antes de o microfone abrir: era atalho, e não fala.
      if (espera !== undefined) largar();
      if (atalhoDeColar(event)) return;
      if (event.key.toLowerCase() !== pttTecla.toLowerCase() || doCampo(event.target, event.key)) return;
      const modificadora = MODIFICADORA.test(event.key);
      // Sozinha, a modificadora não faz nada a evitar, e o que vem com ela é de quem digita.
      if (!modificadora) event.preventDefault();
      aberta = event.code;
      if (modificadora && ehCampo(event.target)) espera = setTimeout(abrir, ESPERA_DE_ATALHO_MS);
      else abrir();
    };
    const up = (event: KeyboardEvent) => {
      if (aberta !== null && event.code === aberta) fechar();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", fechar);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", fechar);
      // Sem ouvinte, ninguém veria a tecla ser solta.
      if (aberta !== null) fechar();
    };
  }, []);
}

/**
 * §9, 2.3.1 — a grade expandida recolhe quando a área de conteúdo passa a mostrar
 * outra coisa.
 *
 * A grade é um overlay **sobre a área de conteúdo** (§4, C11): a lista de canais, o
 * rail e a busca ficam de fora e continuam clicáveis enquanto ela está aberta. Sem
 * este recolhimento, todos eles trocavam o que está por baixo e o resultado ficava
 * escondido — o clique acontecia e a tela não mudava. Vale para o rail (C11 diz que
 * ao voltar é "clicar nela reexpande a grade", isto é, trocar de comunidade deixa a
 * grade recolhida), para o resultado de busca, para o link de mensagem de §4, para
 * a mensagem fixada e para o canal recém-criado.
 *
 * A primeira execução não recolhe: ela acontece no instante em que a grade abre, e
 * aí o alvo não mudou — foi só o efeito montando.
 */
export function useRecolherVozAoNavegar() {
  const expanded = useVoiceStore((state) => state.expanded);
  const destino = useUiStore((state) => state.destino);
  const activeCommunityId = useCommunityStore((state) => state.activeCommunityId);
  const activeChannelId = useCommunityStore((state) =>
    state.activeCommunityId
      ? (state.activeChannelByCommunity[state.activeCommunityId] ?? null)
      : null,
  );

  // Nas DMs a comunidade pode mudar em segundo plano. A escolha explícita de
  // uma conversa (inclusive a que já está aberta) recolhe a grade em abrirDm.
  const alvo = destino === "dm" ? destino : chaveDoAlvo({
    destino,
    communityId: activeCommunityId,
    channelId: activeChannelId,
  });
  const alvoAnterior = useRef<string | null>(null);

  useEffect(() => {
    // A regra mora em `recolhimentoDaVoz.ts`, onde o teste a alcança.
    const recolher = deveRecolherAGrade({
      expandida: expanded,
      anterior: alvoAnterior.current,
      atual: alvo,
    });
    alvoAnterior.current = expanded ? alvo : null;
    if (recolher) useVoiceStore.getState().setExpanded(false);
  }, [expanded, alvo]);
}

/** `Cmd/Ctrl+K` de qualquer lugar dentro de uma comunidade ativa (§8, 1.2). */
export function useSearchShortcut() {
  const activeCommunityId = useCommunityStore(
    (state) => state.activeCommunityId,
  );
  const openSearch = useUiStore((state) => state.openSearch);
  // A busca é da comunidade. Nas conversas diretas o atalho não mostrava nada e deixava a
  // busca aberta à espera: ela aparecia depois, do nada, ao voltar para a comunidade.
  const naComunidade = useUiStore((state) => state.destino === "comunidade");

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey))
        return;
      if (!activeCommunityId || !naComunidade) return;
      event.preventDefault();
      openSearch("community");
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [activeCommunityId, naComunidade, openSearch]);
}
