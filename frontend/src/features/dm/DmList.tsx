import { destinoDm, useTemRascunho } from "../../store/rascunhos";
import { useState } from "react";
import { Check, Clock, Shield, UserPlus } from "lucide-react";

import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { useContextMenu } from "../../components/shell/useContextMenu";
import { cn } from "../../lib/cn";
import { formatClock } from "../../lib/format";
import { DmPeerLabel } from "./DmPeerLabel";
import { mensagensEsperando, nomeDoContato, textoEmComum } from "./dmRegras";
import { useEmComum, useNomeLocalDoContato } from "./useNomeDoContato";
import { DmBloquearModal, DmRecusarModal } from "./DmDialogs";
import { DmDialogosDaConversa } from "./DmDialogosDaConversa";
import { itensDoMenuDaConversa, type DialogoDaConversa } from "./menuDaConversa";
import {
  aceitarConversa,
  abrirConversa,
  bloquearConversa,
  desbloquearConversa,
  esquecerConversa,
} from "../../live/dm";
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

/** Abre a conversa no painel de conteúdo — no Mobile, a lista dá lugar a ela (§16). */
function abrir(conversationId: string) {
  useUiStore.getState().setMobilePane("content");
  void abrirConversa(conversationId);
}

function ItemDeConversa({ item, ativa }: { item: DmConversationItem; ativa: boolean }) {
  const rascunho = useTemRascunho(destinoDm(item.conversationId));
  const bloqueada = item.state === "blocked";
  const menu = useContextMenu();
  const gesto = useGestoDeContexto(menu.abrirNoPonto);
  const [dialogo, setDialogo] = useState<DialogoDaConversa | null>(null);
  const nomeLocal = useNomeLocalDoContato(item.conversationId);
  const nome = nomeDoContato(item.peer, nomeLocal, useEmComum(item.peer.key));
  const muda = useSettingsStore((s) => s.dmMutedByConversation[item.conversationId] === true);
  const alternarMudo = useSettingsStore((s) => s.setDmMuted);
  return (
    <li {...gesto}>
      <button
        type="button"
        onClick={() => abrir(item.conversationId)}
        aria-current={ativa ? "true" : undefined}
        className={cn(
          "flex w-full items-start gap-2 rounded-md px-2 py-2.5 text-left",
          "transition-colors duration-(--duration-fast) ease-out",
          /*
            Era `hover:bg-surface-hover` e `bg-surface-active`: nomes que §5.1 não
            define, então nenhuma das duas classes chegava ao CSS gerado. A lista de
            conversas não tinha hover NEM estado selecionado — a conversa aberta era
            indistinguível das outras. O vocabulário aqui é o do `ChannelListItem`,
            que ocupa exatamente este slot de 240px.
          */
          ativa
            ? "bg-accent-muted-bg text-text-primary inset-ring inset-ring-accent-default/25"
            : "hover:bg-surface-primary hover:text-text-primary",
          // `blocked` é histórico legível, como a comunidade encerrada de U-17.
          bloqueada && "opacity-60",
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <DmPeerLabel peer={item.peer} conversationId={item.conversationId} />
          {/*
            U-33 — "a linha de conversa mostra avatar, nome de exibição e o `handle` …, **o
            trecho da última mensagem**, a hora e o contador de não-lidas". O trecho é o que
            faltava, e ele não é enfeite: sem ele a lista de conversas de dois nomes conhecidos
            não diz qual das duas tem algo novo para ler.

            Tombstone (`excerpt: null`) tem frase própria, a mesma de `DmMessageRow`: mostrar a
            linha vazia devolveria o silêncio no lugar do fato (A26).
          */}
          {/*
            U-33 (emenda de 2026-12-10) — o pedido que eu mandei e ninguém respondeu diz isso
            na própria linha, com ícone e texto (§5.4: cor nunca é pista única). Nunca
            "recusado": recusa, bloqueio e ausência são indistinguíveis (L-28).
          */}
          {rascunho && !ativa && item.state === "accepted" ? (
            <span className="truncate pl-10 text-meta font-semibold text-accent-readable">Rascunho</span>
          ) : item.state === "pending-out" ? (
            // "Pedido enviado · aguardando resposta" não cabe nos 240px ao lado da hora (sobram
            // ~110px), e o corte comia a parte que importa. A frase inteira vai no título.
            <span
              title="Pedido enviado · aguardando resposta"
              className="flex items-center gap-1 truncate pl-10 text-meta text-text-tertiary"
            >
              <Clock size={12} strokeWidth={2} aria-hidden="true" className="shrink-0" />
              <span className="truncate">Pedido pendente</span>
            </span>
          ) : (
            item.lastMessage && (
              // `pl-10` = a largura do avatar `md` (32px) mais o gap de 8px do `DmPeerLabel`:
              // o trecho alinha com o nome, não com a foto.
              <span className={cn(
                "truncate pl-10 text-meta",
                item.unread.count > 0 ? "font-semibold text-text-primary" : "text-text-secondary",
              )}>
                {item.lastMessage.excerpt ?? "Mensagem apagada"}
              </span>
            )
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 pt-1.5">
          {item.lastMessage && (
            <span className="text-meta text-text-tertiary tabular-nums">
              {formatClock(new Date(item.lastMessage.ts))}
            </span>
          )}
          {item.unread.count > 0 && (
            <Badge
              tone="danger"
              count={item.unread.count}
              srLabel={`${item.unread.count} não lidas`}
            />
          )}
        </span>
      </button>
      <Menu
        open={menu.open}
        onClose={menu.close}
        ponto={menu.ponto}
        label={`Ações da conversa com ${nome}`}
        items={itensDoMenuDaConversa({
          state: item.state,
          temNomeLocal: nomeLocal !== undefined,
          muda,
          alternarMudo: (m) => alternarMudo(item.conversationId, m),
          aceitar: () => void aceitarConversa(item.conversationId),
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
  const [bloquear, setBloquear] = useState(false);
  const [recusar, setRecusar] = useState(false);
  const emComum = useEmComum(item.peer.key);
  const nome = nomeDoContato(item.peer, useNomeLocalDoContato(item.conversationId), emComum);
  const contexto = textoEmComum(emComum);

  return (
    <li className={cn("rounded-md bg-surface-elevated p-2", ativa && "ring-1 ring-accent-default")}>
      {/*
        Abrir é LER: a conversa aparece com a barra Aceitar/Bloquear, e nada no caminho
        aceita (§31.9 regra 1). Até `P2P_DM_PENDING_MAX_RECORDS` registros já chegaram — é
        com eles, e com as comunidades em comum, que se decide.
      */}
      <button
        type="button"
        onClick={() => abrir(item.conversationId)}
        aria-current={ativa ? "true" : undefined}
        className="-m-1 flex w-[calc(100%+0.5rem)] flex-col gap-1 rounded-md p-1 text-left transition-colors duration-(--duration-fast) hover:bg-surface-primary"
      >
        <DmPeerLabel peer={item.peer} conversationId={item.conversationId} layout="stacked" />
        {contexto !== null && <span className="text-caption text-text-secondary">{contexto}</span>}
        {item.pendingRecords !== undefined && (
          <span className="text-caption text-text-tertiary tabular-nums">
            {mensagensEsperando(item.pendingRecords)}
          </span>
        )}
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {/* §31.9 regra 1 — o ato. Só aqui, e nunca por abrir a conversa. */}
        <Button size="sm" onClick={() => void aceitarConversa(item.conversationId)}>
          <Check size={16} strokeWidth={2} aria-hidden="true" />
          Aceitar
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setBloquear(true)}>
          Bloquear
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setRecusar(true)}>
          Recusar
        </Button>
      </div>

      <DmBloquearModal
        open={bloquear}
        nomeDoPar={nome}
        onClose={() => setBloquear(false)}
        onConfirm={() => void bloquearConversa(item.conversationId)}
      />
      <DmRecusarModal
        open={recusar}
        nomeDoPar={nome}
        onClose={() => setRecusar(false)}
        onConfirm={() => void esquecerConversa(item.conversationId)}
      />
    </li>
  );
}

export function DmList({ className }: { className?: string }) {
  // O painel vazio da área de conteúdo oferece o mesmo ato, e as duas colunas não têm
  // componente em comum: quem guarda o modal é o `uiStore`.
  const onNovaConversa = useUiStore((s) => s.abrirNovaConversa);
  const conversas = useDmStore((s) => s.conversas);
  const ativa = useDmStore((s) => s.ativa);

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
      {/* `px-4` e `text-heading-3`, como o cabeçalho do `ChannelList`: os dois
          ocupam o MESMO slot de 240px e trocam de lugar quando se alterna entre
          comunidades e conversas. Com `px-3` e `text-body-emphasis` o título
          pulava 4px para a esquerda e encolhia um degrau a cada troca. */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
        <h2 className="min-w-0 flex-1 truncate text-heading-3 text-text-primary">Conversas</h2>
        {/*
          §31.16.1 `dm.open` — a porta de entrada. Sem ela a DM só sabia RECEBER pedido, e
          o comando ficava sem chamador na tela: a mesma família do tópico declarado sem
          produtor que §82.3 nomeia. **L-24** é o que a torna um campo de chave e não uma
          busca — a chave de identidade É o endereço, e não há diretório a consultar.
        */}
        <Button
          variant="icon"
          size="sm"
          onClick={onNovaConversa}
          aria-label="Nova conversa"
          className="shrink-0"
        >
          <UserPlus size={16} strokeWidth={2} aria-hidden="true" />
        </Button>
      </header>

      {/*
        §31.9 regra 4 — o teto de pedidos recebidos precisa aparecer aqui, e o núcleo ainda
        não diz quando ele recusou um (B92). A faixa que havia acendia com o teto de
        conversas de `dm.open`/`dm.accept` (§31.18), que é outro limite, e vira toast.
      */}

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {pedidos.length > 0 && (
          <section aria-labelledby="dm-pedidos" className="mb-3">
            <h3
              id="dm-pedidos"
              className="mb-1 flex items-center gap-1.5 px-2 text-caption text-text-tertiary uppercase"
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

        {abertas.length === 0 && pedidos.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
            {/* `text-body`, como todo vazio do produto: era o único em `text-meta`. */}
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
        ) : (
          <ul className="flex flex-col gap-0.5">
            {abertas.map((c) => (
              <ItemDeConversa key={c.conversationId} item={c} ativa={c.conversationId === ativa} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
