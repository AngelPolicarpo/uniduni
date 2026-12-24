import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Copy, FileText, Link2, Paperclip, Pin, PinOff, SearchX } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilterField } from "../../components/ui/FilterField";
import { Skeleton } from "../../components/ui/Skeleton";
import { SlidePanel } from "../../components/ui/SlidePanel";
import { Spinner } from "../../components/ui/Spinner";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { Tabs } from "../../components/ui/Tabs";
import { cn } from "../../lib/cn";
import { copiarTexto } from "../../lib/copiar";
import { formatMessageTimestamp } from "../../lib/format";
import { normalize } from "../../lib/normalize";
import { anexo, mensagem, pessoaDoFio } from "../../live/adaptadores";
import { useIrAteMensagem } from "../../live/irAteMensagem";
import { textoSemMarcacao, urlSemPontuacaoFinal } from "../../live/markdown";
import {
  rotuloDoMembro,
  selectEscritaSuspensa,
  useCommunityStore,
  useFindMember,
  useHasChannelPermission,
  useLocalMemberId,
} from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import { textoDoTimeout, useMeuTimeout } from "../../store/meuTimeout";
import { useChannelMessages, useMessageStore } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import { NomeDeMembro } from "../members/NomeDeMembro";
import { AttachmentCard } from "./AttachmentCard";
import { useAcervoDoCanal, type AbaDoAcervo } from "./useAcervoDoCanal";
import type { Channel, Community, PessoaDoFio } from "../../domain/types";

export interface ChannelInfoPanelProps {
  community: Community;
  channel: Channel;
  onClose: () => void;
}

/** O que cada aba precisa: o canal, a ida até a mensagem e qual ainda está vindo. */
interface AbaProps {
  channel: Channel;
  indoPara: string | null;
  aoIr: (messageId: string) => void;
}

const ID = "painel-do-canal";
const CARTAO = cn(
  "rounded-xl border border-border-subtle bg-surface-sidebar",
  "transition-colors duration-(--duration-fast) ease-out hover:border-border-strong hover:bg-surface-primary",
);

/** 2.1.2 Painel do canal: o que foi fixado, os arquivos e os links do canal inteiro. */
export function ChannelInfoPanel({ community, channel, onClose }: ChannelInfoPanelProps) {
  const [aba, setAba] = useState<AbaDoAcervo>("pinned");
  const { indoPara, ir } = useIrAteMensagem();
  const hostOffline = useHostStatus(community) === "offline";
  const Aba = { pinned: Fixados, files: Arquivos, links: Links }[aba];

  return (
    <SlidePanel title={channel.name} onClose={onClose} width={320}>
      {/* `px-1` aqui + `px-3` de cada aba = rótulo em 16px, a mesma vertical do título do painel. */}
      <div className="px-1 pt-2">
        <Tabs
          orientation="horizontal"
          idBase={ID}
          activeId={aba}
          onSelect={(id) => setAba(id as AbaDoAcervo)}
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
            Mostrando só o que está salvo neste computador
          </StatusBanner>
        </div>
      )}

      <div
        role="tabpanel"
        id={`${ID}-painel`}
        aria-labelledby={`${ID}-aba-${aba}`}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Aba
          key={channel.id}
          channel={channel}
          indoPara={indoPara}
          aoIr={(messageId) => ir({ communityId: community.id, channelId: channel.id, messageId }, onClose)}
        />
      </div>
    </SlidePanel>
  );
}

function Fixados({ channel, indoPara, aoIr }: AbaProps) {
  const { communityId } = channel;
  const acervo = useAcervoDoCanal("pinned", channel);
  const doCanal = useChannelMessages(channel.id);
  const overrides = useMessageStore((state) => state.overrides);
  const setPinned = useMessageStore((state) => state.setPinned);
  const suspensa = useCommunityStore((state) => selectEscritaSuspensa(state, communityId)) !== null;
  const podeFixar = useHasChannelPermission(communityId, channel.id, "pin_messages") && !suspensa;
  const timeout = useMeuTimeout(communityId);

  // Por cima do que o núcleo respondeu vai o que a tela já sabe: fixar e desafixar aparecem na hora.
  const fixadas = useMemo(() => {
    const porId = new Map((acervo.itens ?? []).map((dto) => [dto.id, { ...mensagem(dto, null), ...overrides[dto.id] }]));
    for (const m of doCanal) porId.set(m.id, m);
    return [...porId.values()]
      .filter((m) => m.pinned && m.deleted !== true && m.hiddenByBan !== true)
      .sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
  }, [acervo.itens, doCanal, overrides]);

  return (
    <Lista
      acervo={acervo}
      quantos={fixadas.length}
      falha="Não foi possível carregar as mensagens fixadas."
      vazio={
        <EmptyState icon={Pin} title="Nenhuma mensagem fixada">
          {podeFixar
            ? "Abra o menu de uma mensagem e escolha “Fixar mensagem” para encontrá-la aqui."
            : "As mensagens fixadas neste canal aparecem aqui."}
        </EmptyState>
      }
    >
      {fixadas.map((m) => (
        <li key={m.id} className="group relative">
          <button
            type="button"
            onClick={() => aoIr(m.id)}
            className={cn(CARTAO, "flex w-full flex-col items-start gap-1 p-3 text-left")}
          >
            {/* O espaço do botão de desafixar, para ele não cobrir a data. */}
            <span className={cn("flex max-w-full", podeFixar && "pr-7")}>
              <Origem
                communityId={communityId}
                identityId={m.authorId}
                pessoa={m.autor}
                quando={new Date(m.timestamp)}
                indo={indoPara === m.id}
              />
            </span>
            {m.content.trim() === "" ? (
              <span className="flex items-center gap-1.5 text-body text-text-secondary">
                <Paperclip size={16} strokeWidth={2} aria-hidden="true" /> Anexo
              </span>
            ) : (
              <span className="line-clamp-2 wrap-anywhere text-body text-text-secondary">
                {textoSemMarcacao(m.content).slice(0, 240)}
              </span>
            )}
          </button>

          {podeFixar && (
            <button
              type="button"
              onClick={(event) => {
                // A linha sai com o botão: sem isto, o foco cairia no corpo da página.
                event.currentTarget.closest("aside")?.focus({ preventScroll: true });
                setPinned(m, false);
              }}
              disabled={timeout !== null}
              aria-label="Desafixar mensagem"
              title={timeout === null ? "Desafixar mensagem" : textoDoTimeout(timeout)}
              // Opacidade, não `hidden`: com `display: none` o botão não recebia Tab.
              className={cn(
                "absolute top-2 right-2 grid size-7 place-items-center rounded-md",
                "text-text-tertiary hover:bg-surface-elevated hover:text-text-primary",
                "disabled:cursor-not-allowed disabled:text-text-disabled disabled:hover:bg-transparent",
                "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
              )}
            >
              <PinOff size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </Lista>
  );
}

function Arquivos({ channel, indoPara, aoIr }: AbaProps) {
  const [filtro, setFiltro] = useState("");
  const termo = normalize(filtro.trim());
  const acervo = useAcervoDoCanal("files", channel, termo !== "");
  const euId = useLocalMemberId(channel.communityId);
  const todos = acervo.itens ?? [];
  const arquivos = todos.filter(({ attachment }) => normalize(attachment.name).includes(termo));

  return (
    <>
      {todos.length > 0 && (
        <div className="px-3 pt-3">
          <FilterField label="Buscar arquivo por nome" value={filtro} onChange={setFiltro} />
        </div>
      )}
      <Lista
        acervo={acervo}
        quantos={arquivos.length}
        falha="Não foi possível carregar os arquivos deste canal."
        vazio={
          termo === "" ? (
            <EmptyState icon={FileText} title="Nenhum arquivo por aqui">
              Os arquivos compartilhados neste canal aparecem aqui.
            </EmptyState>
          ) : (
            <EmptyState icon={SearchX} title="Nenhum arquivo com esse nome">
              Busque por parte do nome ou limpe a busca para ver todos.
            </EmptyState>
          )
        }
      >
        {arquivos.map(({ messageId, at, author, attachment }) => (
          <li key={messageId}>
            <BotaoDaOrigem
              communityId={channel.communityId}
              identityId={author.key}
              pessoa={pessoaDoFio(author)}
              quando={new Date(at)}
              indo={indoPara === messageId}
              aoIr={() => aoIr(messageId)}
            />
            <AttachmentCard attachment={anexo(attachment, channel.communityId)} own={author.key === euId} />
          </li>
        ))}
      </Lista>
    </>
  );
}

function Links({ channel, indoPara, aoIr }: AbaProps) {
  const acervo = useAcervoDoCanal("links", channel);
  const showToast = useToastStore((state) => state.showToast);

  async function copiar(url: string) {
    if (await copiarTexto(url)) showToast("Link copiado", "success");
    else showToast("Não foi possível copiar o link", "error");
  }

  return (
    <Lista
      acervo={acervo}
      quantos={acervo.itens?.length ?? 0}
      falha="Não foi possível carregar os links deste canal."
      vazio={
        <EmptyState icon={Link2} title="Nenhum link por aqui">
          Os links compartilhados neste canal aparecem aqui.
        </EmptyState>
      }
    >
      {acervo.itens?.map(({ messageId, at, author, url: bruta, host }) => {
        const url = urlSemPontuacaoFinal(bruta);
        return (
          <li key={`${messageId} ${bruta}`}>
            <BotaoDaOrigem
              communityId={channel.communityId}
              identityId={author.key}
              pessoa={pessoaDoFio(author)}
              quando={new Date(at)}
              indo={indoPara === messageId}
              aoIr={() => aoIr(messageId)}
            />
            <div className={cn(CARTAO, "mt-1 flex items-center gap-1 pr-2")}>
              {/* Sem prévia: buscar a página vazaria o IP de todo mundo para o site (Apêndice A). */}
              <a
                href={url}
                target="_blank"
                rel="noreferrer noopener"
                title={url}
                className="min-w-0 flex-1 rounded-xl py-2 pl-3"
              >
                <span className="block truncate text-body-emphasis text-accent-readable">{host}</span>
                <span className="block truncate text-meta text-text-tertiary">{url}</span>
              </a>
              <button
                type="button"
                onClick={() => void copiar(url)}
                aria-label={`Copiar link de ${host}`}
                title="Copiar link"
                className="grid size-7 shrink-0 place-items-center rounded-md text-text-tertiary hover:bg-surface-elevated hover:text-text-primary"
              >
                <Copy size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </li>
        );
      })}
    </Lista>
  );
}

/** O corpo comum das três abas: carregando, falhou, vazio, ou a lista com o resto por pedir. */
function Lista({
  acervo,
  quantos,
  falha,
  vazio,
  children,
}: {
  acervo: ReturnType<typeof useAcervoDoCanal>;
  /** Quantos itens a aba vai mesmo desenhar, depois do filtro. */
  quantos: number;
  falha: string;
  vazio: ReactNode;
  children: ReactNode;
}) {
  const { itens, temMais, falhou, buscandoMais, carregarMais, tentarDeNovo } = acervo;
  const semNada = quantos === 0;

  if (semNada && (itens === null || buscandoMais))
    return (
      <div role="status" aria-label="Carregando" className="flex flex-col gap-3 p-3 animate-se-demorar">
        {[0, 1, 2].map((n) => (
          <span key={n} className="flex flex-col gap-2 rounded-xl border border-border-subtle p-3">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-4/5" />
          </span>
        ))}
      </div>
    );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      {semNada && !falhou && vazio}
      {!semNada && <ul className="flex flex-col gap-3">{children}</ul>}
      {falhou ? (
        <div className={cn("flex flex-col items-center gap-3 text-center", semNada ? "px-5 py-10" : "pt-4")}>
          <p role="alert" className="text-body text-text-secondary">
            {semNada ? falha : "Não foi possível atualizar esta lista."}
          </p>
          <Button variant="secondary" size="sm" onClick={tentarDeNovo}>
            Tentar de novo
          </Button>
        </div>
      ) : (
        temMais && (
          <div className="flex justify-center pt-4">
            <Button variant="secondary" size="sm" loading={buscandoMais} onClick={carregarMais}>
              Carregar mais
            </Button>
          </div>
        )
      )}
    </div>
  );
}

interface OrigemProps {
  communityId: string;
  identityId: string;
  /** Como o núcleo nomeia a pessoa: vale para quem já saiu da comunidade. */
  pessoa: PessoaDoFio | undefined;
  quando: Date;
  /** A mensagem é antiga e ainda está sendo trazida para o canal. */
  indo: boolean;
}

/** Quem enviou e quando. */
function Origem({ communityId, identityId, pessoa, quando, indo }: OrigemProps) {
  const membro = useFindMember()(communityId, identityId);
  const quem = membro ?? pessoa;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar
        name={quem ? rotuloDoMembro(quem) : "?"}
        color={quem?.avatarColor ?? "role-neutral"}
        rgb={quem?.avatarRgb}
        imageId={quem?.avatarImageId}
        size="sm"
      />
      {membro ? (
        <NomeDeMembro
          communityId={communityId}
          identityId={identityId}
          nomeClassName="text-body-emphasis text-text-primary"
        />
      ) : (
        <span className="min-w-0 truncate text-body-emphasis text-text-primary">
          {quem ? rotuloDoMembro(quem) : "Alguém que saiu"}
        </span>
      )}
      <span className="shrink-0 text-meta text-text-tertiary">
        {indo ? (
          <Spinner label="Indo até a mensagem" className="size-3 text-accent-readable" />
        ) : (
          formatMessageTimestamp(quando)
        )}
      </span>
    </span>
  );
}

function BotaoDaOrigem({ aoIr, ...origem }: OrigemProps & { aoIr: () => void }) {
  return (
    <button
      type="button"
      onClick={aoIr}
      title="Ir até a mensagem"
      className="flex min-h-7 max-w-full items-center rounded-md px-1 text-left hover:bg-surface-primary"
    >
      <Origem {...origem} />
    </button>
  );
}
