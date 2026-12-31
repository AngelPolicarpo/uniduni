import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Plus, Ticket, Users } from "lucide-react";
import { andarPelasSetas, useParadaUnica } from "../../lib/andarPelasSetas";
import { cn } from "../../lib/cn";
import { movimentoReduzido } from "../../lib/movimentoReduzido";
import { Badge } from "../ui/Badge";
import { Menu } from "../ui/Menu";
import { Tooltip } from "../ui/Tooltip";
import { CommunityIcon } from "./CommunityIcon";
import { maisPertoChamando, useForaDaVista, type Lado, type LadoEscondido } from "./foraDaVista";
import { DmRailButton } from "../../features/dm/DmRailButton";
import { useUiStore } from "../../store/uiStore";
import {
  selectFirstTextChannelId,
  useCommunityStore,
  useJoinedCommunities,
} from "../../store/communityStore";

/**
 * A borda da lista onde há mais comunidades: ela se apaga em vez de cortar o ícone, e um atalho
 * diz o que está chamando fora da vista. Sem isso, uma menção numa comunidade rolada para fora
 * não deixava pista nenhuma.
 */
function BordaDoRail({ lado, escondido, onIr }: { lado: Lado; escondido: LadoEscondido; onIr: () => void }) {
  if (!escondido.mais) return null;
  const Seta = lado === "acima" ? ChevronUp : ChevronDown;
  return (
    <div
      // Atalho de mouse: cada ícone já diz no nome o que tem, e as setas rolam até ele.
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-x-0 z-10 flex h-10 justify-center from-surface-app to-transparent",
        lado === "acima" ? "top-0 items-start bg-linear-to-b" : "bottom-0 items-end bg-linear-to-t",
      )}
    >
      {(escondido.mencoes > 0 || escondido.naoLida) && (
        <button
          type="button"
          tabIndex={-1}
          // O foco fica onde estava: o atalho some assim que o que ele aponta aparece.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onIr}
          className={cn(
            "pointer-events-auto flex h-6 items-center gap-0.5 rounded-full border border-border-strong px-1",
            "bg-surface-elevated text-text-primary shadow-elevated",
            "transition-colors duration-(--duration-fast) ease-out hover:bg-surface-primary",
          )}
        >
          <Seta size={16} strokeWidth={2} />
          {escondido.mencoes > 0 ? (
            <Badge count={escondido.mencoes} />
          ) : (
            <span className="mr-1 h-2 w-1 rounded-full bg-text-primary" />
          )}
        </button>
      )}
    </div>
  );
}

/** O que as setas percorrem: as conversas, cada comunidade e o "+". */
const ITENS = "[data-linha-da-lista]";

/**
 * Rail de comunidades (§8, 1.1) — 72px fixos, `surface-app`.
 * Topo→base: conversas, separador, ícones das comunidades na ordem de entrada, separador e
 * botão "+" (criar/entrar).
 *
 * Só a lista de comunidades rola; conversas e "+" ficam no lugar. Antes o rail inteiro era
 * uma coluna sem rolagem, e com umas dez comunidades o "+" saía da janela.
 *
 * O avatar da identidade local ficava aqui no rodapé e era a porta de 3.1;
 * quem faz os dois papéis agora é a barra de usuário (`UserBar`), embaixo da lista ao lado.
 */
export function CommunityRail() {
  const communities = useJoinedCommunities().filter(c => !c.room);
  const activeCommunityId = useCommunityStore(
    (state) => state.activeCommunityId,
  );
  const setActiveCommunity = useCommunityStore(
    (state) => state.setActiveCommunity,
  );
  const setActiveChannel = useCommunityStore((state) => state.setActiveChannel);
  const openJoinCommunity = useUiStore((state) => state.openJoinCommunity);
  const openCreateCommunity = useUiStore((state) => state.openCreateCommunity);
  const openCommunitySettings = useUiStore(
    (state) => state.openCommunitySettings,
  );
  const abrirComunidades = useUiStore((state) => state.abrirComunidades);
  // No destino de conversas nenhuma comunidade está na tela: a última aberta ficava com a
  // barra de ativo ao lado do botão de conversas, e o rail mostrava dois "ativos".
  const naComunidade = useUiStore((state) => state.destino === "comunidade");

  const [menuOpen, setMenuOpen] = useState(false);

  const rail = useRef<HTMLElement>(null);
  useParadaUnica(rail, ITENS);
  const lista = useRef<HTMLDivElement>(null);
  const fora = useForaDaVista(lista);
  // A comunidade aberta fica à vista: a recém-criada nasce no fim da fila, e na partida a última
  // usada podia estar fora da janela.
  useEffect(() => {
    lista.current?.querySelector("[data-atual]")?.scrollIntoView?.({ block: "nearest" });
  }, [activeCommunityId, naComunidade, communities.length]);

  function irPara(lado: Lado) {
    if (!lista.current) return;
    maisPertoChamando(lista.current, lado)?.scrollIntoView({ block: "center", behavior: movimentoReduzido() ? "auto" : "smooth" });
  }

  function handleSelect(communityId: string) {
    // Escolher uma comunidade sai do destino da DM (U-33): o rail é um seletor só, e
    // deixar os dois "ativos" ao mesmo tempo mentiria sobre o que está na tela.
    abrirComunidades();
    setActiveCommunity(communityId);
    const state = useCommunityStore.getState();
    // Primeira visita cai no primeiro canal de texto da primeira categoria;
    // visitas seguintes mantêm o último canal aberto (§4).
    if (!state.activeChannelByCommunity[communityId]) {
      const channelId = selectFirstTextChannelId(state, communityId);
      if (channelId) setActiveChannel(communityId, channelId);
    }
    const canal = useCommunityStore.getState().activeChannelByCommunity[communityId];
    if (canal) useUiStore.setState({ canalParaEscrever: canal });
  }

  return (
    <nav
      ref={rail}
      aria-label="Comunidades e conversas"
      onKeyDown={(evento) => andarPelasSetas(evento, ITENS)}
      className="flex min-h-0 w-18 flex-1 flex-col items-center gap-2 bg-surface-app pt-1 pb-3"
    >
      {/*
        U-33 / B63(a) — a conversa direta no TOPO do rail, antes das comunidades: ela não
        é uma comunidade, e enfileirá-la entre elas sugeriria que é.
      */}
      <DmRailButton />

      <hr className="my-1 w-8 border-t border-border-default" aria-hidden />

      {/*
        Sem barra de rolagem visível: num rail de 72px ela comeria a coluna. Roda do mouse,
        toque e setas (que rolam até o ícone focado) chegam a todas.
      */}
      <div className="relative flex min-h-0 w-full shrink flex-col">
        <div
          ref={lista}
          // `scroll-py-10`: o ícone trazido à vista para antes da borda que se apaga.
          className="flex min-h-0 w-full scroll-py-10 flex-col items-center gap-3 overflow-y-auto py-1 [scrollbar-width:none]"
        >
          {communities.map((community) => (
            <CommunityIcon
              key={community.id}
              community={community}
              active={naComunidade && community.id === activeCommunityId}
              onSelect={() => handleSelect(community.id)}
              onOpenSettings={(destino) => {
                handleSelect(community.id);
                openCommunitySettings(destino);
              }}
            />
          ))}
        </div>
        <BordaDoRail lado="acima" escondido={fora.acima} onIr={() => irPara("acima")} />
        <BordaDoRail lado="abaixo" escondido={fora.abaixo} onIr={() => irPara("abaixo")} />
      </div>

      {communities.length > 0 && (
        <hr className="my-1 w-8 border-t border-border-default" aria-hidden />
      )}

      <div className="relative flex w-full shrink-0 justify-center">
        <Tooltip label="Criar ou entrar numa comunidade">
          <button
            type="button"
            data-linha-da-lista
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className={cn(
              "grid size-12 place-items-center rounded-full border border-dashed border-accent-default/50",
              "bg-accent-muted-bg text-accent-readable",
              "transition-all duration-(--duration-base) ease-out",
              "hover:rounded-lg hover:bg-accent-default hover:text-text-on-accent",
            )}
          >
            <Plus size={24} strokeWidth={2} />
            <span className="sr-only">Criar ou entrar numa comunidade</span>
          </button>
        </Tooltip>

        <Menu
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          items={[
            {
              id: "create",
              label: "Criar comunidade",
              icon: <Users size={20} strokeWidth={2} />,
              onSelect: openCreateCommunity,
            },
            {
              id: "join",
              label: "Entrar com convite",
              icon: <Ticket size={20} strokeWidth={2} />,
              onSelect: () => openJoinCommunity("manual"),
            },
          ]}
        />
      </div>

      <div className="flex-1" />
    </nav>
  );
}
