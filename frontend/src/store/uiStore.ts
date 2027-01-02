import { create } from "zustand";
import { ativarComunidade, selectChannel, selectCommunity, useCommunityStore } from "./communityStore";
import { useVoiceStore } from "./voiceStore";

/**
 * Estado de sessão da interface (§4) — nada disso vive no router, porque
 * nenhuma dessas coisas é um recurso endereçável.
 *
 * Só o que a Camada 0 precisa por enquanto; painéis (membros/busca/thread),
 * modais de configuração e estado de voz entram nas camadas seguintes.
 */
export type OverlayKind =
  | "join-community"
  | "create-community"
  /** §10, 3.1 — configurações de conta, independentes de comunidade. */
  | "account-settings"
  /** §10, 3.1b — configurações da comunidade ativa (Geral/Cargos/Moderação). */
  | "community-settings"
  | null;

/**
 * De onde 0.3 foi aberta. Só `manual` passa pelo passo 1 (colar código); `mensagem` é o cartão
 * de convite numa conversa, que continua atrás do diálogo mesmo sem comunidade nenhuma.
 */
export type JoinSource = "manual" | "link" | "mensagem";

/**
 * Aba de 3.1 em que as configurações de conta abrem. Quem chega de um aviso específico — o
 * microfone que sumiu, a atualização disponível — cai na aba que resolve o aviso, não em
 * "Minha conta" para procurar.
 */
export type AbaDaConta =
  | "account"
  | SecaoDaConta
  | "devices"
  | "appearance"
  | "notifications"
  | "storage"
  | "network"
  | "about";

/** Minha conta já numa seção: o destino de "Trocar de conta" (U-35) e o do cofre que falta (L-2). */
export type SecaoDaConta = "contas" | "privacidade";

/**
 * O que a área principal está mostrando: a comunidade ativa ou a conversa direta (U-33).
 *
 * É a proposta declarada de **B63(a)** — a DM como entrada no topo do rail, trocando a
 * sidebar pela lista de conversas e o painel principal pela conversa —, e B63(a) continua
 * aberta: nem §31 nem `frontend.md` decidem onde a DM mora. Ficou aqui, e não em
 * `communityStore`, exatamente porque é escolha de navegação e não estado de comunidade:
 * mudar a decisão de B63 troca quem lê este campo, não o resto.
 */
export type Destino = "comunidade" | "dm";

/**
 * §16, Mobile: uma coluna por vez. Qual das duas está em foco não faz
 * sentido no Tablet/Desktop, onde as duas convivem — por isso é só estado de
 * sessão, sem persistência.
 */
export type MobilePane = "channels" | "content";

/**
 * Slot único de painel à direita (§6, §15): membros e thread dividem o
 * mesmo espaço, então abrir um fecha o outro por construção — é um valor só,
 * não dois booleanos que poderiam ficar ambos verdadeiros.
 *
 * A busca (1.2) *não* entra aqui: §8 a descreve como overlay centralizado no
 * topo (command palette), não como painel lateral.
 */
export type RightPanel =
  | { kind: "members"; filtro?: string }
  | { kind: "thread"; rootMessageId: string; channelId: string; communityId: string }
  /** §9, 2.1.2 — fixados/arquivos/links do canal, no mesmo slot. */
  | { kind: "channel-info" }
  | null;

/**
 * Escopo inicial da busca (§8, 1.2): o ícone de lupa do canal abre no canal
 * atual; `Cmd/Ctrl+K` abre na comunidade inteira. Um motor, dois pontos de
 * entrada — e dá para trocar de escopo sem fechar.
 */
export type SearchScope = "channel" | "community";

/**
 * §10, 3.4 — gestão de canais e categorias. Fora do `overlay` porque cada
 * caixa destas carrega o alvo junto (qual canal, qual categoria), e um union
 * de strings não tem onde guardar isso.
 */
export type ChannelDialog =
  | { kind: "create-channel"; categoryId?: string }
  | { kind: "edit-channel"; channelId: string }
  /** §10 3.4 (emenda de 2026-12-11) — "Mover para outra categoria…". */
  | { kind: "move-channel"; channelId: string }
  | { kind: "delete-channel"; channelId: string }
  | { kind: "create-category" }
  | { kind: "edit-category"; categoryId: string }
  | { kind: "delete-category"; categoryId: string }
  | null;

/** §9, 2.1 — highlight breve da mensagem alcançada por busca ou link. */
export const HIGHLIGHT_MS = 1500;

interface UiState {
  destino: Destino;
  /**
   * U-33 — o modal de abrir conversa (§31.16.1 `dm.open`). Mora aqui porque **duas
   * colunas** o abrem: a lista, que fica na coluna da esquerda do shell, e o painel
   * vazio, que fica na área de conteúdo. Não há componente que contenha os dois, e o
   * deep link `u/` (B64) o abre de fora dos dois.
   */
  dmNovaConversa: boolean;
  /**
   * U-33 (emenda de 2026-12-10) — a confirmação de pedir conversa a um membro. Mora aqui
   * pelo mesmo motivo do modal acima: quem a abre (o menu de membro, o popover de perfil)
   * fecha ao escolher, e o modal precisa continuar de pé. A comunidade é de onde veio o
   * pedido, para o modal mostrar a pessoa pelo nome que ela usa lá.
   */
  pedidoDeConversa: { readonly peerKey: string; readonly communityId: string } | null;
  overlay: OverlayKind;
  joinSource: JoinSource;
  mobilePane: MobilePane;
  canalParaEscrever: string | null;
  dmParaEscrever: string | null;
  abrirParaEscrever: (channelId: string) => void;
  rightPanel: RightPanel;
  searchScope: SearchScope | null;
  highlightedMessageId: string | null;
  /**
   * ↑ com o campo vazio (§9 2.1): o `id` da linha que deve abrir em edição. A linha, e não a
   * mensagem: a mesma mensagem está no canal e na thread aberta ao lado.
   */
  edicaoPedida: string | null;
  pedirEdicao: (linhaId: string | null) => void;
  channelDialog: ChannelDialog;
  abrirDm: (mobilePane?: MobilePane, dmParaEscrever?: string | null) => void;
  abrirNovaConversa: () => void;
  fecharNovaConversa: () => void;
  pedirConversa: (pedido: { peerKey: string; communityId: string }) => void;
  fecharPedidoDeConversa: () => void;
  abrirComunidades: () => void;
  voltarParaChamada: () => void;
  recolherChamada: () => void;
  openJoinCommunity: (source?: JoinSource) => void;
  openCreateCommunity: () => void;
  abaDaConta: AbaDaConta;
  openAccountSettings: (aba?: AbaDaConta) => void;
  /** `"convite"` abre já no formulário de convite (menu do ícone do rail, §8 1.1). */
  openCommunitySettings: (destino?: "convite") => void;
  conviteAoAbrir: boolean;
  closeOverlay: () => void;
  /** Quantos diálogos abertos têm algo por salvar, ou uma escrita no ar. */
  rascunhosAbertos: number;
  /** Um link de fora (§3.5) quer a tela, e há rascunho aberto: espera a pessoa decidir. */
  telaPedida: (() => void) | null;
  /** Fecha o que está aberto e segue. Com rascunho, quem o tem pergunta antes (`useDescarte`). */
  pedirATela: (seguir: () => void) => void;
  ficarNaTela: () => void;
  /** Devolve quem solta: ao salvar, descartar ou fechar, o link que esperava segue. */
  guardarRascunho: () => () => void;
  setMobilePane: (pane: MobilePane) => void;
  toggleMembersPanel: () => void;
  toggleChannelInfoPanel: () => void;
  openThreadPanel: (rootMessageId: string, channelId: string, communityId: string) => void;
  closeRightPanel: () => void;
  openSearch: (scope: SearchScope) => void;
  setSearchScope: (scope: SearchScope) => void;
  closeSearch: () => void;
  highlightMessage: (messageId: string) => void;
  openChannelDialog: (dialog: NonNullable<ChannelDialog>) => void;
  closeChannelDialog: () => void;
}

export const useUiStore = create<UiState>()((set, get) => ({
  destino: "comunidade",
  dmNovaConversa: false,
  pedidoDeConversa: null,
  overlay: null,
  joinSource: "manual",
  mobilePane: "channels",
  canalParaEscrever: null,
  dmParaEscrever: null,
  abrirParaEscrever: (channelId) =>
    set({ mobilePane: "content", rightPanel: null, highlightedMessageId: null, canalParaEscrever: channelId }),
  rightPanel: null,
  searchScope: null,
  highlightedMessageId: null,
  edicaoPedida: null,
  pedirEdicao: (linhaId) => set({ edicaoPedida: linhaId }),
  channelDialog: null,

  // Trocar de destino volta o Mobile para a coluna da lista: a navegação sequencial de
  // §16 começa pela esquerda, e cair direto no conteúdo esconderia a lista recém-aberta.
  // A busca aberta na comunidade não segue para as conversas: ela não aparece lá, e
  // reaparecia ao voltar, sem ninguém ter pedido.
  abrirDm: (mobilePane = "channels", dmParaEscrever = null) => {
    // Escolher a conversa que já estava aberta também deve trazê-la à frente.
    const voz = useVoiceStore.getState();
    if (voz.expanded) voz.setExpanded(false);
    set({ destino: "dm", mobilePane, dmParaEscrever, rightPanel: null, searchScope: null });
  },
  abrirComunidades: () => set({ destino: "comunidade" }),

  // Voltar pelo painel traz a lista de canais da chamada. Eventos de mídia podem abrir
  // a grade por conta própria e nesse caso a navegação continua onde estava.
  voltarParaChamada: () => {
    const voz = useVoiceStore.getState();
    const { communityId, channelId } = voz;
    const comunidades = useCommunityStore.getState();
    const comunidade = selectCommunity(comunidades, communityId);
    const { destino } = get();
    const anterior = comunidades.activeCommunityId;
    const jaNaComunidade = destino === "comunidade" && anterior === communityId;
    if (
      jaNaComunidade || voz.semChamada || !voz.localId || !channelId ||
      !comunidade || comunidade.room || !comunidades.joinedCommunityIds.includes(comunidade.id) ||
      selectChannel(comunidades, channelId)?.communityId !== comunidade.id
    ) {
      voz.setExpanded(true);
      return;
    }

    // O destaque da voz pertence à grade. O último canal de texto fica guardado.
    ativarComunidade(comunidade.id);
    set({ destino: "comunidade", rightPanel: null, searchScope: null, highlightedMessageId: null });
    voz.setExpanded(true, { destino, communityId: anterior });
  },

  // Só a seta de recolher volta ao chat de origem. Escolher outro destino descarta o retorno.
  recolherChamada: () => {
    const voz = useVoiceStore.getState();
    const origem = voz.origemDaGrade;
    voz.setExpanded(false);
    if (!origem) return;
    const comunidades = useCommunityStore.getState();
    if (origem.communityId && comunidades.joinedCommunityIds.includes(origem.communityId)) {
      comunidades.setActiveCommunity(origem.communityId);
    }
    set({ destino: origem.destino, rightPanel: null, searchScope: null, highlightedMessageId: null });
  },

  abrirNovaConversa: () => set({ dmNovaConversa: true }),
  fecharNovaConversa: () => set({ dmNovaConversa: false }),
  pedirConversa: (pedidoDeConversa) => set({ pedidoDeConversa }),
  fecharPedidoDeConversa: () => set({ pedidoDeConversa: null }),

  openJoinCommunity: (source = "manual") =>
    set({ overlay: "join-community", joinSource: source }),

  openCreateCommunity: () => set({ overlay: "create-community" }),

  abaDaConta: "account",
  openAccountSettings: (aba = "account") => set({ overlay: "account-settings", abaDaConta: aba }),

  conviteAoAbrir: false,
  openCommunitySettings: (destino) =>
    set({ overlay: "community-settings", conviteAoAbrir: destino === "convite" }),

  closeOverlay: () => set({ overlay: null }),

  rascunhosAbertos: 0,
  telaPedida: null,
  pedirATela: (seguir) => {
    if (get().rascunhosAbertos > 0) {
      set({ telaPedida: seguir });
      return;
    }
    set({ telaPedida: null, overlay: null, channelDialog: null });
    seguir();
  },
  ficarNaTela: () => set({ telaPedida: null }),
  guardarRascunho: () => {
    set((state) => ({ rascunhosAbertos: state.rascunhosAbertos + 1 }));
    return () => {
      set((state) => ({ rascunhosAbertos: state.rascunhosAbertos - 1 }));
      const { telaPedida, pedirATela } = get();
      if (telaPedida !== null) pedirATela(telaPedida);
    };
  },

  setMobilePane: (pane) => set({ mobilePane: pane }),

  toggleMembersPanel: () =>
    set((state) => ({
      rightPanel: state.rightPanel?.kind === "members" ? null : { kind: "members" },
    })),

  toggleChannelInfoPanel: () =>
    set((state) => ({
      rightPanel:
        state.rightPanel?.kind === "channel-info" ? null : { kind: "channel-info" },
    })),

  openThreadPanel: (rootMessageId, channelId, communityId) =>
    set({ rightPanel: { kind: "thread", rootMessageId, channelId, communityId } }),

  closeRightPanel: () => set({ rightPanel: null }),

  openSearch: (scope) => set({ searchScope: scope }),
  setSearchScope: (scope) => set({ searchScope: scope }),
  closeSearch: () => set({ searchScope: null }),

  openChannelDialog: (dialog) => set({ channelDialog: dialog }),
  closeChannelDialog: () => set({ channelDialog: null }),

  highlightMessage: (messageId) => {
    set({ highlightedMessageId: messageId });
    window.setTimeout(() => {
      // Só apaga se ainda for a mesma: outra busca no meio manda nela.
      if (useUiStore.getState().highlightedMessageId === messageId)
        set({ highlightedMessageId: null });
    }, HIGHLIGHT_MS);
  },
}));
