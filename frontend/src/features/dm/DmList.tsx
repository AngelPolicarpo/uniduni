import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Ban, BellOff, Check, Clock, MoreHorizontal, PencilLine, Shield, UserPlus } from "lucide-react";

import { Badge } from "../../components/ui/Badge";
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
  useUiStore.getState().setMobilePane("content");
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
  const menu = useContextMenu();
  const gesto = useGestoDeContexto(menu.abrirNoPonto);
  const [dialogo, setDialogo] = useState<DialogoDaConversa | null>(null);
  const nomeLocal = useNomeLocalDoContato(item.conversationId);
  const nome = nomeDoContato(item.peer, nomeLocal, useEmComum(item.peer.key));
  const muda = useSettingsStore((s) => s.dmMutedByConversation[item.conversationId] === true);
  const alternarMudo = useSettingsStore((s) => s.setDmMuted);
  const euHex = useIdentityStore((s) => s.identity?.publicKey ?? null);
  const ultima = item.lastMessage;
  const data = ultima && displayDate(new Date(ultima.ts));
  const naoLidas = item.unread.count;
  // Silenciada perde o destaque, como o canal silenciado (§6). O número fica, sem o vermelho.
  const destaque = naoLidas > 0 && !muda;

  return (
    <li ref={ref} {...gesto} className="group relative">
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
          className={cn(
            "flex w-full rounded-md px-2 py-2 text-left",
            "transition-colors duration-(--duration-fast) ease-out",
            ativa
              ? "bg-accent-muted-bg inset-ring inset-ring-accent-default/25"
              : "hover:bg-surface-primary",
          )}
        >
          <DmPeerLabel
            peer={item.peer}
            conversationId={item.conversationId}
            layout="stacked"
            apagado={bloqueada}
            className="flex-1"
            aoLado={
              data && (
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
              )
            }
            subtitulo={
              <span className="flex h-5 min-w-0 items-center gap-1.5">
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
                    {ultima &&
                      (ultima.excerpt === null
                        ? "Mensagem apagada"
                        : `${ultima.author.key === euHex ? "Você: " : ""}${textoSemMarcacao(ultima.excerpt)}`)}
                  </span>
                )}
                {muda && (
                  <BellOff
                    size={16}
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
          state: item.state,
          temNomeLocal: nomeLocal !== undefined,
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
            onClick={() => void aceitarConversa(item.conversationId)}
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

export function DmList({ className }: { className?: string }) {
  // O painel vazio da área de conteúdo oferece o mesmo ato, e as duas colunas não têm
  // componente em comum: quem guarda o modal é o `uiStore`.
  const onNovaConversa = useUiStore((s) => s.abrirNovaConversa);
  const conversas = useDmStore((s) => s.conversas);
  const lista = useDmStore((s) => s.lista);
  const ativa = useDmStore((s) => s.ativa);
  const coluna = useRef<HTMLElement>(null);
  useParadaUnica(coluna, LINHAS, ACOES);
  const foco = useFocoDaLinhaQueSai(coluna, LINHAS);

  const pedidos = selecionarPedidos(conversas);
  const abertas = selecionarConversas(conversas);

  return (
    <div
      className={cn(
        // §16 — no Mobile a lista É a tela (o rail de 72px fica ao lado); do Tablet para
        // cima ela volta aos 240px do slot da lista de canais.
        "flex min-w-0 flex-1 flex-col border-r border-border-subtle bg-surface-sidebar tablet:w-60 tablet:flex-none",
        className,
      )}
    >
      {/* A mesma medida do cabeçalho do `ChannelList`: os dois ocupam o MESMO slot de 240px e
          trocam de lugar quando se alterna entre comunidades e conversas. */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border-subtle pr-1 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-heading-3 text-text-primary">Conversas</h2>
        {/*
          §31.16.1 `dm.open` — a porta de entrada. **L-24** é o que a torna um campo de chave e
          não uma busca: a chave de identidade É o endereço, e não há diretório a consultar.
        */}
        <Tooltip label="Nova conversa" side="bottom">
          <Button variant="icon" size="sm" onClick={onNovaConversa} aria-label="Nova conversa">
            <UserPlus size={20} strokeWidth={2} aria-hidden="true" />
          </Button>
        </Tooltip>
      </header>

      {/*
        §31.9 regra 4 — o teto de pedidos recebidos precisa aparecer aqui, e o núcleo ainda
        não diz quando ele recusou um (B92). A faixa que havia acendia com o teto de
        conversas de `dm.open`/`dm.accept` (§31.18), que é outro limite, e vira toast.
      */}

      <nav
        ref={coluna}
        aria-label="Conversas"
        onKeyDown={(evento) => andarPelasSetas(evento, LINHAS, ACOES)}
        {...foco}
        // `scroll-py-2`: a linha trazida à vista pelas setas para antes da borda, com o anel inteiro.
        className="min-h-0 flex-1 scroll-py-2 overflow-y-auto p-2"
      >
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

        {abertas.length > 0 ? (
          <ul className="flex flex-col gap-0.5">
            {abertas.map((c) => (
              <ItemDeConversa key={c.conversationId} item={c} ativa={c.conversationId === ativa} />
            ))}
          </ul>
        ) : pedidos.length > 0 ? null : lista === "carregando" ? (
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
            <p className="text-body text-text-tertiary">Nenhuma conversa ainda.</p>
            {/*
              O vazio aponta a saída: com **L-24** não há busca, e sem esta indicação a
              tela deixava a pessoa sem próximo passo nenhum. Do Tablet para cima quem a
              aponta é o painel, que está vazio ao lado — dois convites para o mesmo ato
              deixavam o mais visível dos dois sem ação nenhuma.
            */}
            <Button size="sm" variant="ghost" onClick={onNovaConversa} className="tablet:hidden">
              <UserPlus size={16} strokeWidth={2} aria-hidden="true" />
              Nova conversa
            </Button>
          </div>
        )}
      </nav>
    </div>
  );
}
