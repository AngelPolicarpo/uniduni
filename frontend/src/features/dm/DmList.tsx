import { useEffect, useRef, useState } from "react";
import { ChevronDown, FolderPlus, PenLine, Plus, Star, Pin, UsersRound, ArrowLeft, Link2 } from "lucide-react";
import { FilterField } from "../../components/ui/FilterField";
import { abrirLista, atividade, atualizarAgenda, formatoArrasto, idSala, mover, organizar, termo, type Categoria } from "./agenda";
import { EditarCategoria, MarcaDoContato } from "./Organizar";
import { ItemSala, NovaSala } from "./Salas";
import { useJoinedCommunities, useCommunityStore } from "../../store/communityStore";
import { useToastStore } from "../../store/toastStore";
import type { ReactNode } from "react";
import { Ban, BellOff, Check, Clock, MoreHorizontal, NotebookPen, PencilLine, Shield, UserPlus } from "lucide-react";

import { Badge } from "../../components/ui/Badge";
import { mostrarMensagem, useStorageStore } from "../../store/storageStore";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { Skeleton } from "../../components/ui/Skeleton";
import { Tooltip } from "../../components/ui/Tooltip";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { useContextMenu } from "../../components/shell/useContextMenu";
import { andarPelasSetas, useParadaUnica } from "../../lib/andarPelasSetas";
import { cn } from "../../lib/cn";
import { useFocoDaLinhaQueSai } from "../../lib/focoDaLinhaQueSai";
import { displayDate, formatListTimestamp } from "../../lib/format";
import { DicaDoNome, DmPeerLabel } from "./DmPeerLabel";
import { mensagensEsperando, naoLidasPorExtenso, nomeDoContato, textoEmComum } from "./dmRegras";
import { useEmComum, useNomeLocalDoContato } from "./useNomeDoContato";
import { DmDialogosDaConversa } from "./DmDialogosDaConversa";
import { itensDoMenuDaConversa, type DialogoDaConversa } from "./menuDaConversa";
import {
  aceitarConversa,
  abrirConversa,
  desbloquearConversa,
  sincronizarConversas,
} from "../../live/dm";
import { textoSemMarcacao } from "../../live/markdown";
import { destinoDm, useTemRascunho } from "../../store/rascunhos";
import { useIdentityStore } from "../../store/identityStore";
import { useSettingsStore } from "../../store/settingsStore";
import {
  selecionarConversas,
  selecionarPedidos,
  useDmStore,
} from "../../store/dmStore";
import { useUiStore } from "../../store/uiStore";
import type { DmConversationItem } from "../../ipc/dto";

/**
 * A lista de conversas e a seção de pedidos — U-33, no slot de 240px da lista de canais.
 *
 * O pedido (`pending-in`) fica numa seção **própria** no topo, e não como uma conversa
 * comum. A razão é §31.9 regra 1: **aceitar é o que cria o meu core**, e portanto é um
 * ato. Uma linha que abrisse a conversa e aceitasse de passagem faria o ato acontecer por
 * engano, e ele não é desfazível — o `dm.hello` já estaria no log.
 *
 * Emenda de 2026-12-10 — o pedido ABRE para leitura (o aceite continua sendo só o botão), e
 * diz o que se sabe de quem pede: as comunidades em comum. As linhas de conversa têm o mesmo
 * menu do "⋯" do cabeçalho no botão direito e no long-press.
 */

/** O que as setas percorrem, e as ações ("⋯", as três do pedido) que ficam a um Tab da linha (§19.4). */
const LINHAS = "[data-linha-da-lista]";
const ACOES = "[data-acao-da-linha]";

/** Abre a conversa no painel de conteúdo — no Mobile, a lista dá lugar a ela (§16). */
function abrir(conversationId: string) {
  if (useUiStore.getState().destino !== "dm") useUiStore.getState().abrirDm();
  useUiStore.setState({ mobilePane: "content", dmParaEscrever: conversationId });
  void abrirConversa(conversationId);
}

/** A conversa aberta de outro lugar (uma chamada, um membro) pode estar fora da área visível. */
function useAVistaQuandoAtiva(ativa: boolean) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (ativa) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [ativa]);
  return ref;
}

/** A linha de baixo quando ela diz um estado, e não uma mensagem: ícone e texto (§5.4). */
function Estado({ icone, children }: { icone: ReactNode; children: string }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1 text-meta text-text-tertiary">
      {icone}
      <span className="truncate">{children}</span>
    </span>
  );
}

function ItemDeConversa({ item, ativa }: { item: DmConversationItem; ativa: boolean }) {
  const ref = useAVistaQuandoAtiva(ativa);
  const rascunho = useTemRascunho(destinoDm(item.conversationId));
  const bloqueada = item.state === "blocked";
  const ajustes = useSettingsStore(s => s.dmAgenda.itens[item.conversationId]);
  const menu = useContextMenu();
  const gesto = useGestoDeContexto(menu.abrirNoPonto);
  const [dialogo, setDialogo] = useState<DialogoDaConversa | null>(null);
  const nomeLocal = useNomeLocalDoContato(item.conversationId);
  const nome = nomeDoContato(item.peer, nomeLocal, useEmComum(item.peer.key));
  const muda = useSettingsStore((s) => s.dmMutedByConversation[item.conversationId] === true);
  const alternarMudo = useSettingsStore((s) => s.setDmMuted);
  const euHex = useIdentityStore((s) => s.identity?.publicKey ?? null);
  const ultima = item.lastMessage;
  const ultimaId = useDmStore((s) => ultima && s.porConversa[item.conversationId]?.mensagens.findLast((m) =>
    m.ordSum === ultima.ordSum && m.author.key === ultima.author.key)?.id);
  const exibirTrecho = useStorageStore((s) => !ultima || mostrarMensagem(s, item.conversationId, ultimaId ?? "", ultima.ts));
  const ligacao = (ajustes?.chamada ?? 0) > (ultima?.ts ?? 0);
  const data = (ultima || ligacao) && displayDate(new Date(atividade(ultima?.ts ?? 0, ajustes)));
  const naoLidas = item.unread.count;
  // Silenciada perde o destaque, como o canal silenciado (§6). O número fica, sem o vermelho.
  const destaque = naoLidas > 0 && !muda;

  return (
    <li ref={ref} {...gesto} className="group relative" draggable={!bloqueada}
      onDragStart={e => { e.dataTransfer.setData(formatoArrasto, item.conversationId); e.dataTransfer.effectAllowed = "move"; }}>
      <DicaDoNome
        peer={item.peer}
        conversationId={item.conversationId}
        estado={item.state === "pending-out" ? "Pedido enviado · aguardando resposta" : undefined}
        side="right"
        className="w-full"
      >
        <button
          type="button"
          data-linha-da-lista={item.conversationId}
          onClick={() => abrir(item.conversationId)}
          aria-current={ativa ? "true" : undefined}
          className="conversation-item py-1.5"
        >
          {!bloqueada && <MarcaDoContato peer={item.peer} id={item.conversationId} />}
          <DmPeerLabel
            peer={item.peer}
            conversationId={item.conversationId}
            layout="lista"
            apagado={bloqueada}
            className="relative flex-1"
            aoLado={
              <>
              {!bloqueada && ajustes?.favorito && <Star aria-label="Favorito" size={13} fill="currentColor" className="shrink-0 self-center text-role-gold" />}
              {!bloqueada && ajustes?.fixado && <Pin aria-label="Fixado" size={13} className="shrink-0 self-center text-accent-readable" />}
              {data && (
                // Cede o canto ao "⋯", como os indicadores da linha de canal.
                <span
                  className={cn(
                    "ml-auto shrink-0 text-meta text-text-tertiary tabular-nums",
                    "transition-opacity duration-(--duration-fast) ease-out",
                    "group-hover:opacity-0 group-has-focus-visible:opacity-0",
                    menu.open && "opacity-0",
                  )}
                >
                  {formatListTimestamp(data)}
                </span>
              )}
              </>
            }
            subtitulo={
              <span className="flex min-w-0 items-center gap-1.5 empty:hidden">
                {/*
                  U-33 — o trecho da última mensagem. O estado que muda o que se pode fazer (pedido
                  sem resposta, bloqueio) ocupa o lugar dele. Nunca "recusado": recusa, bloqueio e
                  ausência são indistinguíveis (L-28).
                */}
                {bloqueada ? (
                  <Estado icone={<Ban size={12} strokeWidth={2} aria-hidden="true" className="shrink-0" />}>
                    Bloqueada
                  </Estado>
                ) : item.state === "pending-out" ? (
                  <Estado icone={<Clock size={12} strokeWidth={2} aria-hidden="true" className="shrink-0" />}>
                    Pedido pendente
                  </Estado>
                ) : rascunho && !ativa ? (
                  <span className="inline-flex min-w-0 flex-1 items-center gap-1 text-caption text-accent-readable">
                    <PencilLine size={13} aria-hidden="true" />
                    Rascunho
                  </span>
                ) : (
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-meta",
                      destaque ? "font-semibold text-text-primary" : "text-text-secondary",
                    )}
                  >
                    {/* Tombstone tem frase própria (A26): linha vazia seria silêncio no lugar do fato. */}
                    {ligacao ? "Chamada de voz" : ultima && exibirTrecho &&
                      (ultima.excerpt === null
                        ? "Mensagem apagada"
                        : `${ultima.author.key === euHex ? "Você: " : ""}${textoSemMarcacao(ultima.excerpt)}`)}
                  </span>
                )}
                {muda && (
                  <BellOff
                    size={14}
                    strokeWidth={2}
                    role="img"
                    aria-label="Silenciada"
                    className="shrink-0 text-text-tertiary"
                  />
                )}
                {naoLidas > 0 &&
                  (muda ? (
                    <span className="shrink-0 text-meta text-text-tertiary tabular-nums">
                      <span aria-hidden="true">{naoLidas > 99 ? "99+" : naoLidas}</span>
                      <span className="sr-only">{naoLidasPorExtenso(naoLidas)}</span>
                    </span>
                  ) : (
                    <Badge count={naoLidas} srLabel={naoLidasPorExtenso(naoLidas)} />
                  ))}
              </span>
            }
          />
        </button>
      </DicaDoNome>

      {/* O caminho sem botão direito (§19.4), igual ao da linha de canal. */}
      <span className="absolute top-1 right-1">
        <Tooltip label="Opções da conversa" side="top">
          <button
            type="button"
            onClick={menu.toggle}
            data-acao-da-linha
            aria-label={`Opções da conversa com ${nome}`}
            aria-haspopup="menu"
            aria-expanded={menu.open}
            className={cn(
              "grid size-8 place-items-center rounded-md",
              "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
              // Aparece com o foco da linha, que é de onde o Tab chega aqui.
              "opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 focus-visible:bg-surface-elevated",
              menu.open && "opacity-100",
            )}
          >
            <MoreHorizontal size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tooltip>
      </span>

      <Menu
        open={menu.open}
        onClose={menu.close}
        side="bottom"
        ponto={menu.ponto}
        label={`Ações da conversa com ${nome}`}
        items={itensDoMenuDaConversa({
          id: item.conversationId, ajustes,
          state: item.state,
          muda,
          alternarMudo: (m) => alternarMudo(item.conversationId, m),
          desbloquear: () => void desbloquearConversa(item.conversationId),
          abrir: setDialogo,
        })}
      />
      <DmDialogosDaConversa
        conversa={item}
        nome={nome}
        aberto={dialogo}
        onClose={() => setDialogo(null)}
      />
    </li>
  );
}

function Pedido({ item, ativa }: { item: DmConversationItem; ativa: boolean }) {
  const ref = useAVistaQuandoAtiva(ativa);
  const [dialogo, setDialogo] = useState<DialogoDaConversa | null>(null);
  const emComum = useEmComum(item.peer.key);
  const nome = nomeDoContato(item.peer, useNomeLocalDoContato(item.conversationId), emComum);
  const contexto = textoEmComum(emComum);

  return (
    <li
      ref={ref}
      className={cn(
        "rounded-md bg-surface-elevated p-2",
        ativa && "inset-ring inset-ring-accent-default/60",
      )}
    >
      {/*
        Abrir é LER: a conversa aparece com a barra do pedido, e nada no caminho aceita
        (§31.9 regra 1). Até `P2P_DM_PENDING_MAX_RECORDS` registros já chegaram — é com eles,
        e com as comunidades em comum, que se decide.
      */}
      <DicaDoNome
        peer={item.peer}
        conversationId={item.conversationId}
        side="right"
        className="-m-1 w-[calc(100%+0.5rem)]"
      >
        <button
          type="button"
          data-linha-da-lista={item.conversationId}
          onClick={() => abrir(item.conversationId)}
          aria-current={ativa ? "true" : undefined}
          // `scroll-mt-8`: pelas setas, o primeiro pedido traz junto o título "Pedidos (N)".
          className="flex w-full scroll-mt-8 rounded-md p-1 text-left transition-colors duration-(--duration-fast) hover:bg-surface-primary"
        >
          <DmPeerLabel
            peer={item.peer}
            conversationId={item.conversationId}
            layout="stacked"
            className="flex-1"
            subtitulo={
              <>
                {contexto !== null && (
                  // Quebra em vez de cortar: é com isto que se decide.
                  <span className="mt-1 wrap-anywhere text-meta text-text-secondary">{contexto}</span>
                )}
                {item.pendingRecords !== undefined && (
                  <span className="text-meta text-text-secondary tabular-nums">
                    {mensagensEsperando(item.pendingRecords)}
                  </span>
                )}
              </>
            }
          />
        </button>
      </DicaDoNome>
      {/* §31.9 regra 1 — aceitar é o ato, nunca o efeito de abrir. Com o pedido aberto, as três
          ações estão na conversa: repeti-las aqui dava dois "Aceitar" na mesma tela. */}
      {!ativa && (
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            data-acao-da-linha
            className="col-span-2"
            // Quem aceita quer conversar: a conversa abre junto.
            onClick={() => {
              abrir(item.conversationId);
              void aceitarConversa(item.conversationId);
            }}
            leadingIcon={<Check size={16} strokeWidth={2} aria-hidden="true" />}
          >
            Aceitar
          </Button>
          <Button size="sm" variant="secondary" data-acao-da-linha onClick={() => setDialogo("recusar")}>
            Recusar
          </Button>
          <Button size="sm" variant="secondary" data-acao-da-linha onClick={() => setDialogo("bloquear")}>
            Bloquear
          </Button>
        </div>
      )}

      <DmDialogosDaConversa
        conversa={item}
        nome={nome}
        aberto={dialogo}
        onClose={() => setDialogo(null)}
      />
    </li>
  );
}

function ListaCarregando() {
  return (
    <div role="status" aria-label="Carregando as conversas" className="flex flex-col gap-0.5">
      {["w-24", "w-32", "w-20"].map((largura) => (
        <div key={largura} className="flex gap-2 px-2 py-2">
          <Skeleton className="mt-0.5 size-8 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
            <Skeleton className={cn("h-3", largura)} />
            <Skeleton className="h-2.5 w-16" />
            <Skeleton className="h-2.5 w-36" />
          </div>
        </div>
      ))}
    </div>
  );
}

function useArrastoDeConversa() {
  const [arrastando, arrastar] = useState(false);
  useEffect(() => {
    function inicio(e: DragEvent) { if (e.dataTransfer?.types.includes(formatoArrasto)) arrastar(true); }
    function fim() { arrastar(false); }
    window.addEventListener("dragstart", inicio);
    window.addEventListener("dragend", fim);
    window.addEventListener("drop", fim);
    return () => {
      window.removeEventListener("dragstart", inicio);
      window.removeEventListener("dragend", fim);
      window.removeEventListener("drop", fim);
    };
  }, []);
  return arrastando;
}

function Secao({ categoria, quantidade, editar, children, buscando, mostrar, arrastando }: {
  categoria: Categoria; quantidade: number; editar: () => void; children: ReactNode; buscando: boolean; mostrar: boolean; arrastando: boolean;
}) {
  const [sobre, receber] = useState(false);
  const id = categoria.id;
  const aberta = !categoria.recolhida || buscando || arrastando;
  return <section aria-label={categoria.nome} className={cn("rounded-lg", mostrar && "mb-2", sobre && arrastando && "bg-accent-muted-bg ring-1 ring-accent-default")}
    onDragOver={e => {
      if (!e.dataTransfer.types.includes(formatoArrasto)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move"; receber(true);
    }}
    onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) receber(false); }}
    onDrop={e => {
      const chave = e.dataTransfer.getData(formatoArrasto);
      if (!chave) return;
      e.preventDefault(); receber(false);
      if (!mover(chave, id)) useToastStore.getState().showToast("Esta categoria já tem uma sala. Mova a outra sala primeiro.", "info");
    }}>
    {mostrar && <div className="group/categoria flex h-8 items-center gap-1 pr-1 text-text-tertiary">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-1 rounded-sm px-1 py-1 text-left text-caption tracking-[0.08em] uppercase hover:text-text-secondary"
        data-linha-da-lista={id || undefined}
        aria-expanded={aberta} disabled={!id}
        onClick={() => atualizarAgenda(a => ({ ...a, categorias: a.categorias.map(c => c.id === id ? { ...c, recolhida: !c.recolhida } : c) }))}>
        {id && <ChevronDown size={16} className={cn("shrink-0 transition-transform duration-(--duration-fast)", !aberta && "-rotate-90")} />}
        <span className="truncate">{categoria.nome}</span>
        <span className="ml-1 text-caption font-normal tracking-normal tabular-nums">{quantidade}</span>
      </button>
      {id && <button type="button" aria-label={"Editar categoria " + categoria.nome} onClick={editar} data-acao-da-linha
        className="grid size-7 shrink-0 place-items-center rounded-sm text-text-tertiary transition-opacity hover:bg-surface-elevated hover:text-text-primary
          pointer-fine:opacity-0 group-hover/categoria:opacity-100 group-focus-within/categoria:opacity-100"><PenLine size={14} /></button>}
    </div>}
    {aberta && (quantidade ? <ul className="flex flex-col gap-1">{children}</ul> : mostrar &&
      <div className="mx-1 rounded-lg border border-dashed border-border-default p-2 text-center text-caption text-text-tertiary">
        {arrastando ? "Solte aqui" : "Arraste uma conversa aqui"}
      </div>)}
  </section>;
}

export function DmList(props: { className?: string }) {
  const filtro = useDmStore(s => s.filtro);
  return <ListaFiltrada key={filtro} {...props} />;
}

function ListaFiltrada({ className }: { className?: string }) {
  // O painel vazio da área de conteúdo oferece o mesmo ato, e as duas colunas não têm
  // componente em comum: quem guarda o modal é o `uiStore`.
  const onNovaConversa = useUiStore((s) => s.abrirNovaConversa);
  const conversas = useDmStore((s) => s.conversas);
  const lista = useDmStore((s) => s.lista);
  const ativa = useDmStore((s) => s.ativa);
  const notas = useDmStore((s) => s.notasAbertas);
  const coluna = useRef<HTMLElement>(null);
  useParadaUnica(coluna, LINHAS, ACOES);
  const foco = useFocoDaLinhaQueSai(coluna, LINHAS);

  const filtro = useDmStore(s => s.filtro);
  const todas = filtro === "todas";
  const bloqueadas = filtro === "bloqueadas";
  const agenda = useSettingsStore(s => s.dmAgenda);
  const nomes = useSettingsStore(s => s.dmNomeDoContato);
  const comum = useDmStore(s => s.emComum);
  const [busca, buscar] = useState("");
  const [categoria, editar] = useState<Categoria | "nova" | null>(null);
  const [novaSala, criarSala] = useState(false);
  const acoes = useContextMenu();
  const salas = useJoinedCommunities().filter(c => c.room);
  const arrastando = useArrastoDeConversa();
  const salaAtiva = useCommunityStore(s => s.activeCommunityId);
  const naSala = useUiStore(s => s.destino !== "dm");
  const selecionar = (novo: typeof filtro) => { buscar(""); abrirLista(novo); };
  const consulta = termo(busca);
  const visiveis = selecionarConversas(conversas);
  const nBloqueios = visiveis.filter(c => c.state === "blocked").length;
  const nomeDe = (c: DmConversationItem) => nomeDoContato(c.peer, nomes[c.conversationId], comum[c.peer.key]);
  const achou = (c: DmConversationItem) => termo([nomeDe(c), c.peer.displayName, c.peer.handle].join(" ")).includes(consulta);
  const pedidos = todas ? selecionarPedidos(conversas).filter(achou) : [];
  const contatos = visiveis.filter(c => (c.state === "blocked") === bloqueadas && achou(c) &&
    (filtro !== "favoritas" || agenda.itens[c.conversationId]?.favorito)).map(c => ({
      id: c.conversationId, nome: nomeDe(c), atividade: atividade(c.activity ?? c.lastMessage?.ts ?? 0, agenda.itens[c.conversationId]), sala: false,
      linha: <ItemDeConversa key={c.conversationId} item={c} ativa={!naSala && c.conversationId === ativa} />,
    }));
  const grupos = todas ? salas.filter(c => termo(c.name).includes(consulta)).map(c => ({
    id: idSala(c.id), nome: c.name, atividade: atividade(c.room!.activity, agenda.itens[idSala(c.id)]), sala: true,
    linha: <ItemSala key={idSala(c.id)} sala={c} ativa={naSala && salaAtiva === c.id} />,
  })) : [];
  const secoes = organizar(agenda, [...contatos, ...grupos], !todas);
  const existentes = contatos.length + grupos.length;
  const novoContato = () => { selecionar("todas"); onNovaConversa(); };
  const titulo = todas ? "Conversas" : bloqueadas ? "Bloqueados" : "Favoritos";
  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col bg-surface-sidebar", className)}>
      <header className="shell-header relative gap-0.5 pr-2 pl-4">
        {!todas && <Button variant="icon" size="sm" aria-label="Todas as conversas" onClick={() => selecionar("todas")}><ArrowLeft size={18}/></Button>}
        <h2 className="min-w-0 flex-1 truncate text-heading-3 text-text-primary">{titulo}</h2>
        {todas && <>
          <Tooltip label="Contatos bloqueados" side="bottom">
            <Button variant="icon" size="sm" aria-label="Contatos bloqueados" onClick={() => selecionar("bloqueadas")}>
              <Ban size={16} />
            </Button>
          </Tooltip>
          <Tooltip label="Nova conversa" side="bottom">
            <Button variant="icon" size="sm" onClick={novoContato} aria-label="Nova conversa"><UserPlus size={18}/></Button>
          </Tooltip>
          <div className="relative">
            <Tooltip label="Salas e categorias" side="bottom">
              <Button variant="icon" size="sm" aria-label="Salas e categorias" aria-expanded={acoes.open} aria-haspopup="menu" onClick={acoes.toggle}
                className={cn(acoes.open && "bg-surface-elevated text-text-primary")}><Plus size={20}/></Button>
            </Tooltip>
            <Menu open={acoes.open} onClose={acoes.close} label="Salas e categorias" side="bottom-end" items={[
              { id: "sala", label: "Criar sala privada", icon: <UsersRound size={16}/>, onSelect: () => criarSala(true) },
              { id: "entrar", label: "Entrar com convite", icon: <Link2 size={16}/>, onSelect: () => useUiStore.getState().openJoinCommunity() },
              { id: "categoria", label: "Nova categoria", divisorAntes: true, icon: <FolderPlus size={16}/>, onSelect: () => editar("nova") },
            ]}/>
          </div>
        </>}
      </header>
      <div className="px-3 pt-3 pb-2"><FilterField compacto label={todas ? "Buscar conversas" : bloqueadas ? "Buscar bloqueados" : "Buscar favoritos"} value={busca} onChange={buscar} /></div>
      {categoria && <EditarCategoria {...(categoria === "nova" ? {} : { categoria })} fechar={() => editar(null)} />}
      {novaSala && <NovaSala fechar={() => criarSala(false)} />}
      <nav ref={coluna} aria-label="Conversas"
        onKeyDown={(evento) => andarPelasSetas(evento, LINHAS, ACOES)} {...foco}
        className="min-h-0 flex-1 scroll-py-2 overflow-y-auto px-2 pt-1 pb-3">
        {todas && !consulta && <button type="button" aria-label="Notas" data-linha-da-lista="notas" aria-current={notas && !naSala ? "true" : undefined}
          onClick={() => {
            useDmStore.setState({ ativa: null, ultima: null, detalhe: null, notasAbertas: true });
            useUiStore.setState({ destino: "dm", mobilePane: "content", dmParaEscrever: null, rightPanel: null, searchScope: null });
          }}
          className="conversation-item mb-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-surface-elevated text-text-secondary"><NotebookPen size={18} /></span>
          <span className="flex flex-col text-body-emphasis text-text-primary">
            <span data-nome>Notas</span>
            <span className="text-meta text-text-tertiary">Só neste dispositivo</span>
          </span>
        </button>}
        {bloqueadas && nBloqueios > 0 && <p className="px-2 pt-1 pb-3 text-caption text-text-secondary">Os contatos bloqueados não podem enviar novos pedidos nem ligar para você.</p>}
        {pedidos.length > 0 && (
          <section aria-labelledby="dm-pedidos" className="mb-3">
            <h3
              id="dm-pedidos"
              className="mb-1 flex items-center gap-1.5 px-2 py-1 text-caption text-text-tertiary tracking-[0.08em] uppercase"
            >
              <Shield size={12} strokeWidth={2} aria-hidden="true" />
              Pedidos ({pedidos.length})
            </h3>
            <ul className="flex flex-col gap-1.5">
              {pedidos.map((p) => (
                <Pedido key={p.conversationId} item={p} ativa={p.conversationId === ativa} />
              ))}
            </ul>
          </section>
        )}

        {secoes.map(secao => {
          const categorizada = todas && agenda.categorias.length > 0;
          if (!secao.linhas.length && (!categorizada || consulta || (!secao.id && !arrastando))) return null;
          return <Secao key={secao.id} categoria={secao} quantidade={secao.linhas.length} editar={() => editar(secao)} arrastando={arrastando}
            buscando={!!consulta} mostrar={categorizada}>{secao.linhas.map(l => l.linha)}</Secao>;
        })}
        {existentes || pedidos.length || (todas && agenda.categorias.length && !consulta) ? null : lista === "carregando" ? (
          <ListaCarregando />
        ) : lista === "falhou" ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-2 py-8 text-center">
            <p className="text-body text-text-secondary">Não foi possível carregar as conversas.</p>
            <Button size="sm" variant="secondary" onClick={() => void sincronizarConversas()}>
              Tentar de novo
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
            {filtro === "favoritas" && <Star className="text-role-gold" size={22} />}
            <p className="text-body text-text-tertiary">{consulta ? "Nenhum resultado" : todas ? "Nenhuma conversa ainda" :
              bloqueadas ? "Nenhum contato bloqueado" : "Use Favoritar contato no menu de uma conversa."}</p>
            {/*
              O vazio aponta a saída: com **L-24** não há busca, e sem esta indicação a
              tela deixava a pessoa sem próximo passo nenhum. Do Tablet para cima quem a
              aponta é o painel, que está vazio ao lado — dois convites para o mesmo ato
              deixavam o mais visível dos dois sem ação nenhuma.
            */}
            {todas && !consulta && <Button size="sm" variant="ghost" onClick={novoContato} className="tablet:hidden">
              <UserPlus size={16} strokeWidth={2} aria-hidden="true" />
              Nova conversa
            </Button>}
          </div>
        )}
      </nav>
    </div>
  );
}
