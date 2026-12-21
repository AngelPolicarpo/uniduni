import { useMemo, useState } from "react";
import { FilterField } from "../../components/ui/FilterField";
import { normalize } from "../../lib/normalize";
import { EmptyState } from "../../components/ui/EmptyState";
import { FileText, Link2, Pin, PinOff, SearchX } from "lucide-react";
import { cn } from "../../lib/cn";
import { analisarMarkdown, type No } from "../../live/markdown";
import { Avatar } from "../../components/ui/Avatar";
import { SlidePanel } from "../../components/ui/SlidePanel";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { Tabs } from "../../components/ui/Tabs";
import { formatFileSize, formatMessageTimestamp } from "../../lib/format";
import { useCommunityStore, useFindMember, useHasChannelPermission, rotuloDoMembro } from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import { anexosDaMensagem, useAnexosRemotos, useChannelMessages, useMessageStore } from "../../store/messageStore";
import { useUiStore } from "../../store/uiStore";
import { NomeDeMembro } from "../members/NomeDeMembro";
import type {
  Attachment,
  Channel,
  Community,
  Message,
} from "../../domain/types";

/**
 * As URLs de uma mensagem, na ordem em que aparecem — a aba Links sai daqui.
 *
 * Quem decide o que é link é o MESMO analisador que desenha a mensagem
 * (`live/markdown.ts`), e não uma regex sobre o texto cru. A regex não sabia o que
 * é bloco de código: um `https://api.exemplo.com/v1` dentro de um snippet virava
 * "link compartilhado" que a conversa nem renderiza como tal; e ela levava junto a
 * pontuação colada ("veja https://x.com." dava um link terminado em ponto).
 */
function urlsDaMensagem(content: string): string[] {
  const achadas: string[] = [];
  const visitar = (nos: readonly No[]): void => {
    for (const no of nos) {
      if (no.t === "link" && /^https?:\/\//i.test(no.href)) achadas.push(no.href);
      else if (no.t === "negrito" || no.t === "italico") visitar(no.filhos);
    }
  };
  visitar(analisarMarkdown(content));
  return achadas;
}

interface LinkEntry {
  /** `<id da mensagem>-<posição da URL nela>` — estável por ocorrência. */
  id: string;
  url: string;
  host: string;
  message: Message;
}

interface EntryHeaderProps {
  communityId: string;
  message: Message;
}

function EntryHeader({ communityId, message }: EntryHeaderProps) {
  const findMember = useFindMember();
  const member = findMember(communityId, message.authorId);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar
        name={member ? rotuloDoMembro(member) : "Alguém"}
        color={member?.avatarColor ?? "role-neutral"}
        rgb={member?.avatarRgb}
        imageId={member?.avatarImageId}
        size="sm"
      />
      {member ? (
        <NomeDeMembro
          communityId={communityId}
          identityId={message.authorId}
          nomeClassName="text-body-emphasis text-text-primary"
        />
      ) : (
        <span className="min-w-0 truncate text-body-emphasis text-text-primary">Alguém</span>
      )}
      <span className="shrink-0 text-meta text-text-tertiary">
        {formatMessageTimestamp(new Date(message.timestamp))}
      </span>
    </span>
  );
}

export interface ChannelInfoPanelProps {
  community: Community;
  channel: Channel;
  onClose: () => void;
}

/**
 * 2.1.2 Painel do canal — Fixados / Arquivos / Links.
 *
 * Dá destino ao ato de fixar e superfície ao acervo do canal: até esta parte,
 * fixar uma mensagem não levava a lugar nenhum, e o `Attachment` de §2 só
 * existia dentro da mensagem onde foi postado.
 */
export function ChannelInfoPanel({
  community,
  channel,
  onClose,
}: ChannelInfoPanelProps) {
  const [filtro, setFiltro] = useState("");
  const [tab, setTab] = useState("pinned");
  const messages = useChannelMessages(channel.id);
  const anexosRemotos = useAnexosRemotos();
  const setPinned = useMessageStore((state) => state.setPinned);
  const highlightMessage = useUiStore((state) => state.highlightMessage);
  const canPin = useHasChannelPermission(community.id, channel.id, "pin_messages");
  const hostOffline = useHostStatus(community) === "offline";
  const setActiveChannel = useCommunityStore((state) => state.setActiveChannel);

  // §18.2 (emenda de 2026-12-02, B15) — a raiz de thread oculta por ban fica no canal, marcada,
  // mas não é listada: nem fixada, nem com anexo, nem com link.
  const visiveis = useMemo(
    () => messages.filter((message) => message.hiddenByBan !== true),
    [messages],
  );
  const pinned = useMemo(
    () => visiveis.filter((message) => message.pinned).reverse(),
    [visiveis],
  );

  const attachments = useMemo(() => {
    const found: { attachment: Attachment; message: Message }[] = [];
    for (const message of visiveis)
      // `message.attachments` só tem conteúdo na bolha PRÓPRIA: §15.6.1 não põe
      // anexo na lista do canal, e o adaptador zera o campo em toda mensagem
      // projetada. O anexo real vem da hidratação de `query.message` — sem
      // juntá-la aqui, a aba anunciava "nenhum arquivo" com o card do arquivo
      // desenhado na conversa logo atrás do painel.
      for (const attachment of anexosDaMensagem(message, anexosRemotos[message.id]))
        found.push({ attachment, message });
    return found.reverse();
  }, [visiveis, anexosRemotos]);

  const termo = normalize(filtro.trim());
  const arquivos = termo
    ? attachments.filter(({ attachment }) => normalize(attachment.name).includes(termo))
    : attachments;

  const links = useMemo(() => {
    const found: LinkEntry[] = [];
    for (const message of visiveis) {
      const urls = urlsDaMensagem(message.content);
      for (let i = 0; i < urls.length; i += 1) {
        const url = urls[i]!;
        let host = url;
        try {
          host = new URL(url).host;
        } catch {
          // URL malformada continua sendo mostrada crua, sem quebrar a aba.
        }
        // A ordem dentro da mensagem identifica a ocorrência: a mesma URL pode
        // aparecer duas vezes na mesma mensagem, e o índice da lista muda
        // quando uma mensagem anterior é apagada.
        found.push({ id: `${message.id}-${i}`, url, host, message });
      }
    }
    // §9, 2.1.2 e docs/deltas-ux-v2.md:511 — lista até 8 links web mais recentes.
    return found.reverse().slice(0, 8);
  }, [visiveis]);

  function jumpTo(message: Message) {
    setActiveChannel(community.id, channel.id);
    highlightMessage(message.id);
    onClose();
  }

  return (
    <SlidePanel title={channel.name} onClose={onClose} width={320}>
      <div className="flex min-h-0 flex-1 flex-col">
        {/* `px-1` aqui + `px-3` de cada aba = rótulo em 16px, a mesma vertical do
            título do painel. Com `px-3` no container as abas começavam em 24px. */}
        <div className="px-1 pt-2">
          <Tabs
            orientation="horizontal"
            activeId={tab}
            onSelect={setTab}
            items={[
              { id: "pinned", label: "Fixados" },
              { id: "files", label: "Arquivos" },
              { id: "links", label: "Links" },
            ]}
          />
        </div>

        {/* premissa 6 — réplica local parcial: a aba mostra só o que chegou. */}
        {hostOffline && (
          <div className="px-4 pt-2">
            <StatusBanner tone="offline" inset>
              Mostrando só o que está salvo neste dispositivo
            </StatusBanner>
          </div>
        )}

        {tab === "files" && attachments.length > 0 && (
          <div className="px-3 pt-3">
            <FilterField label="Buscar arquivo por nome" value={filtro} onChange={setFiltro} />
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "pinned" &&
            (pinned.length === 0 ? (
              <EmptyState icon={Pin} title="Nenhuma mensagem fixada">
                {canPin && !hostOffline
                  ? "Abra o menu de uma mensagem e escolha “Fixar mensagem” para encontrá-la aqui."
                  : "As mensagens fixadas neste canal aparecerão aqui."}
              </EmptyState>
            ) : (
              <ul className="flex flex-col gap-1 p-3">
                {pinned.map((message) => (
                  <li key={message.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => jumpTo(message)}
                      className={cn(
                        "flex w-full flex-col items-start gap-1 rounded-xl border border-border-subtle bg-surface-sidebar p-3 text-left",
                        "transition-colors duration-(--duration-fast) ease-out",
                        "hover:border-border-strong hover:bg-surface-primary",
                      )}
                    >
                      <EntryHeader
                        communityId={community.id}
                        message={message}
                      />
                      <span className="line-clamp-2 text-body text-text-secondary">
                        {message.content}
                      </span>
                    </button>

                    {canPin && (
                      <button
                        type="button"
                        onClick={() => setPinned(message, false)}
                        aria-label="Desafixar mensagem"
                        // Opacidade, não `hidden`: com `display: none` o botão não recebia Tab.
                        className={cn(
                          "absolute top-2 right-2 grid size-7 place-items-center rounded-md",
                          "text-text-tertiary hover:bg-surface-elevated hover:text-text-primary",
                          "opacity-0 group-hover:opacity-100 focus-visible:bg-surface-elevated focus-visible:opacity-100",
                        )}
                      >
                        <PinOff size={16} strokeWidth={2} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ))}

          {tab === "files" &&
            (attachments.length === 0 ? (
              <EmptyState icon={FileText} title="Nenhum arquivo por aqui">
                Os arquivos compartilhados neste canal aparecerão aqui.
              </EmptyState>
            ) : arquivos.length === 0 ? (
              <EmptyState icon={SearchX} title="Nenhum arquivo encontrado">
                Busque por parte do nome ou limpe a busca para ver os arquivos disponíveis.
              </EmptyState>
            ) : (
              <ul className="flex flex-col gap-2 p-3">
                {arquivos.map(({ attachment, message }) => (
                  <li key={`${message.id}-${attachment.id}`}>
                    <button
                      type="button"
                      onClick={() => jumpTo(message)}
                      className={cn(
                        "flex w-full flex-col items-start gap-2 rounded-xl border border-border-subtle bg-surface-sidebar p-3 text-left",
                        "transition-colors duration-(--duration-fast) ease-out",
                        "hover:border-border-strong hover:bg-surface-primary",
                      )}
                    >
                      <span className="flex w-full items-center gap-2 text-body-emphasis text-text-primary">
                        <FileText size={18} className="shrink-0 text-accent-readable" aria-hidden="true" />
                        <span className="truncate" title={attachment.name}>{attachment.name}</span>
                      </span>
                      <span className="text-meta text-text-tertiary">
                        {formatFileSize(attachment.sizeBytes)} ·{" "}
                        {attachment.availablePeers}{" "}
                        {attachment.availablePeers === 1 ? "peer" : "peers"}
                        {attachment.hostAvailable && " + host"}
                      </span>
                      <EntryHeader
                        communityId={community.id}
                        message={message}
                      />
                    </button>
                  </li>
                ))}
              </ul>
            ))}

          {tab === "links" &&
            (links.length === 0 ? (
              <EmptyState icon={Link2} title="Nenhum link por aqui">
                Os links compartilhados neste canal aparecerão aqui.
              </EmptyState>
            ) : (
              <ul className="flex flex-col gap-1 p-3">
                {links.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => jumpTo(entry.message)}
                      className={cn(
                        "flex w-full flex-col items-start gap-1 rounded-md p-2 text-left",
                        "transition-colors duration-(--duration-fast) ease-out",
                        "hover:bg-surface-primary",
                      )}
                    >
                      {/* Sem preview/unfurl: buscar a página vazaria o IP de
                          todo mundo pro site linkado (Apêndice A). */}
                      <span className="w-full truncate text-body-emphasis text-text-primary">
                        {entry.host}
                      </span>
                      <span className="w-full truncate text-meta text-text-tertiary">
                        {entry.url}
                      </span>
                      <EntryHeader
                        communityId={community.id}
                        message={entry.message}
                      />
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      </div>
    </SlidePanel>
  );
}
