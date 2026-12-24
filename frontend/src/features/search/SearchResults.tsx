import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { CircleAlert, Hash, Paperclip, Search, SearchX, Volume2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "../../lib/cn";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Skeleton } from "../../components/ui/Skeleton";
import { Spinner } from "../../components/ui/Spinner";
import { api } from "../../ipc/api";
import { formatMessageTimestamp } from "../../lib/format";
import { motivoDaRecusa } from "../../live/recusas";
import { rotuloDoMembro, useFindMember } from "../../store/communityStore";
import { MarcaDeNomeRepetido, NomeDeMembro } from "../members/NomeDeMembro";
import {
  LISTAS_IDS,
  destacarCasamentos,
  destacarNome,
  opcaoId,
  trechoDaMensagem,
} from "./searchIndex";
import type { PessoaAchada, TrechoDestacado } from "./searchIndex";
import type { Resultados } from "./useSearchQuery";
import type { SearchChannelHit, SearchMessageHit } from "../../domain/types";

export type Selectable =
  | { type: "message"; message: SearchMessageHit }
  | { type: "channel"; channel: SearchChannelHit }
  | { type: "member"; pessoa: PessoaAchada };

function Destacado({ trechos }: { trechos: TrechoDestacado[] }) {
  return trechos.map((trecho, i) =>
    trecho.match ? (
      <mark key={i} className="rounded-sm bg-accent-muted-bg text-accent-readable">
        {trecho.text}
      </mark>
    ) : (
      <span key={i}>{trecho.text}</span>
    ),
  );
}

export interface SearchResultsProps {
  communityId: string;
  /** Termo já debounced — é o que casa com o realce dos trechos. */
  debounced: string;
  resultados: Resultados;
  /** Alguém pediu alguma coisa: digitou ou marcou filtro. */
  asked: boolean;
  /** Só há palavras de uma letra, que o núcleo ignora (§23.1). */
  curta: boolean;
  comFiltros: boolean;
  /** Nome do canal quando a busca está presa a ele. */
  canalDoEscopo: string | undefined;
  searching: boolean;
  /** Código de §20 da consulta que falhou. */
  erro: string | null;
  expandida: boolean;
  ampliando: boolean;
  /** A mensagem escolhida que ainda está sendo trazida para o canal. */
  indoPara: string | null;
  recentes: readonly SearchChannelHit[];
  selected: number;
  onHover: (index: number) => void;
  onActivate: (item: Selectable) => void;
  onExpandir: () => void;
  onTentarDeNovo: () => void;
  onLimparFiltros: () => void;
  onBuscarEmTudo: () => void;
}

/**
 * O corpo do painel de busca: canais recentes enquanto ninguém pediu nada,
 * esqueleto durante a consulta, e os três grupos de resultado (§8, 1.2).
 *
 * O índice de seleção é achatado sobre os três grupos, na ordem em que eles
 * aparecem — é o mesmo número que a navegação por teclado move.
 */
export function SearchResults(props: SearchResultsProps) {
  const { asked, searching, erro, debounced, resultados, selected, onHover, onActivate } = props;
  const { messages, channels, pessoas, mais } = resultados;
  const opcao = (index: number, item: Selectable) => ({
    index,
    selected: selected === index,
    onHover,
    onActivate: () => onActivate(item),
  });

  if (!asked)
    return (
      <Secao titulo="Canais recentes" id={LISTAS_IDS[1]}>
        {props.recentes.length === 0 ? (
          <li className="px-2 py-2 text-body text-text-tertiary">Abra um canal para ele aparecer aqui.</li>
        ) : (
          props.recentes.map((channel, i) => (
            <Opcao key={channel.id} {...opcao(i, { type: "channel", channel })}>
              <LinhaDeCanal channel={channel} query="" />
            </Opcao>
          ))
        )}
      </Secao>
    );

  // "Nenhum resultado" para uma letra era falso: ninguém tinha procurado.
  if (props.curta)
    return (
      <EmptyState icon={Search} title="Continue digitando">
        A busca começa a partir de duas letras.
      </EmptyState>
    );

  if (searching) return <Procurando />;

  if (erro !== null)
    return (
      <Aviso
        icon={CircleAlert}
        titulo="Não foi possível buscar agora"
        texto={erro === "E_NO_PORT" ? motivoDaRecusa(erro) : "Tente de novo em instantes."}
      >
        <Button variant="secondary" size="sm" onClick={props.onTentarDeNovo}>
          Tentar novamente
        </Button>
      </Aviso>
    );

  if (messages.length + channels.length + pessoas.length === 0) return <NadaEncontrado {...props} />;

  return (
    // `listbox`/`option` de verdade, e não `aria-selected` solto num botão: o foco fica no
    // campo, então é este contrato (campo `combobox` → lista `listbox` → item `option`) que
    // faz o leitor de tela anunciar o resultado que as setas apontam.
    <div className="space-y-3">
      {messages.length > 0 && (
        <div>
          <Secao titulo="Mensagens" contagem={contar(messages, mais.messages)} id={LISTAS_IDS[0]}>
            <Mensagens {...props} />
          </Secao>
          {mais.messages && !props.expandida && (
            <button
              type="button"
              onClick={props.onExpandir}
              disabled={props.ampliando}
              className="mt-0.5 h-8 rounded-md px-2 text-meta font-medium text-accent-readable enabled:hover:underline disabled:text-text-tertiary"
            >
              {props.ampliando ? "Trazendo os outros resultados…" : "Ver todos os resultados de mensagens"}
            </button>
          )}
          {mais.messages && props.expandida && (
            <p className="px-2 py-1.5 text-meta text-text-tertiary">
              Estas são as {messages.length} mais recentes. Use os filtros para chegar às outras.
            </p>
          )}
        </div>
      )}
      {channels.length > 0 && (
        <Secao titulo="Canais" contagem={contar(channels, mais.channels)} id={LISTAS_IDS[1]}>
          {channels.map((channel, i) => (
            <Opcao key={channel.id} {...opcao(messages.length + i, { type: "channel", channel })}>
              <LinhaDeCanal channel={channel} query={debounced} />
            </Opcao>
          ))}
        </Secao>
      )}
      {pessoas.length > 0 && (
        <Secao titulo="Membros" contagem={contar(pessoas, mais.pessoas)} id={LISTAS_IDS[2]}>
          {pessoas.map((pessoa, i) => (
            <Opcao key={pessoa.identityId} {...opcao(messages.length + channels.length + i, { type: "member", pessoa })}>
              <LinhaDePessoa pessoa={pessoa} query={debounced} />
            </Opcao>
          ))}
        </Secao>
      )}
    </div>
  );
}

/** O número é o que está na tela; o "+" diz que existe mais. */
const contar = (itens: unknown[], haMais: boolean) => `${itens.length}${haMais ? "+" : ""}`;

function Secao({
  titulo,
  contagem,
  id,
  children,
}: {
  titulo: string;
  contagem?: string;
  id: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h3 className="px-2 py-1 text-caption text-text-tertiary uppercase">
        {contagem === undefined ? titulo : `${titulo} — ${contagem}`}
      </h3>
      <ul id={id} role="listbox" aria-label={titulo} className="mt-0.5 space-y-0.5">
        {children}
      </ul>
    </section>
  );
}

function Opcao({
  index,
  selected,
  onHover,
  onActivate,
  children,
}: {
  index: number;
  selected: boolean;
  onHover: (index: number) => void;
  onActivate: () => void;
  children: ReactNode;
}) {
  return (
    <li role="presentation">
      <button
        type="button"
        id={opcaoId(index)}
        role="option"
        // Fora da ordem de tabulação: quem navega é o campo, pelo `aria-activedescendant`, e um
        // Tab por resultado tornaria a lista intransitável.
        tabIndex={-1}
        aria-selected={selected}
        // Só o ponteiro que anda escolhe. Com `mouseenter`, a lista rolando debaixo do mouse
        // parado roubava a seleção de quem estava nas setas.
        onPointerMove={(evento) => {
          if (!selected && (evento.movementX !== 0 || evento.movementY !== 0)) onHover(index);
        }}
        onClick={onActivate}
        className={cn(
          "flex w-full gap-3 rounded-md px-2 py-2 text-left",
          selected && "bg-accent-muted-bg",
        )}
      >
        {children}
      </button>
    </li>
  );
}

/**
 * O nome do arquivo das mensagens que são só um anexo. O resultado da busca traz o texto e não o
 * anexo: numa busca por "Tipo: Anexo", todas as linhas diriam a mesma coisa.
 */
function useNomesDosAnexos(communityId: string, itens: readonly SearchMessageHit[]): Record<string, string> {
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const faltam = itens.filter((m) => m.content.trim() === "" && nomes[m.id] === undefined).map((m) => m.id);
  const chave = faltam.join(" ");

  useEffect(() => {
    if (chave === "") return;
    let vivo = true;
    void Promise.all(
      chave.split(" ").map((messageId) =>
        api
          .message({ communityId, messageId })
          .then((m) => [messageId, m?.attachment?.name ?? "Anexo"] as const)
          // Sem o nome a linha continua dizendo "Anexo", que é verdade.
          .catch(() => [messageId, "Anexo"] as const),
      ),
    ).then((achados) => {
      if (vivo) setNomes((atuais) => ({ ...atuais, ...Object.fromEntries(achados) }));
    });
    return () => {
      vivo = false;
    };
  }, [chave, communityId]);

  return nomes;
}

function Mensagens({
  communityId,
  debounced,
  resultados,
  indoPara,
  selected,
  onHover,
  onActivate,
}: SearchResultsProps) {
  const findMember = useFindMember();
  const nomesDosAnexos = useNomesDosAnexos(communityId, resultados.messages);
  return resultados.messages.map((message, index) => {
    const author = findMember(communityId, message.authorId);
    const trecho = trechoDaMensagem(message.content, debounced);
    return (
      <Opcao
        key={message.id}
        index={index}
        selected={selected === index}
        onHover={onHover}
        onActivate={() => onActivate({ type: "message", message })}
      >
        <Avatar
          name={author ? rotuloDoMembro(author) : "?"}
          color={author?.avatarColor ?? "role-neutral"}
          rgb={author?.avatarRgb}
          imageId={author?.avatarImageId}
          size="md"
          className="mt-0.5"
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2 text-meta text-text-tertiary">
            {author ? (
              <NomeDeMembro
                communityId={communityId}
                identityId={author.identityId}
                className="shrink-0 max-w-[45%]"
                nomeClassName="font-medium text-text-secondary"
              />
            ) : (
              <span className="shrink-0 font-medium text-text-secondary">Alguém que saiu</span>
            )}
            <span className="min-w-0 truncate">#{message.channelName}</span>
            <span className="ml-auto shrink-0 whitespace-nowrap">
              {indoPara === message.id ? (
                <Spinner label="Indo até a mensagem" className="size-3 text-accent-readable" />
              ) : (
                formatMessageTimestamp(new Date(message.timestamp))
              )}
            </span>
          </span>
          {trecho === "" ? (
            <span className="mt-0.5 flex items-center gap-1.5 text-body text-text-secondary">
              <Paperclip size={16} strokeWidth={2} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{nomesDosAnexos[message.id] ?? "Anexo"}</span>
            </span>
          ) : (
            <span className="mt-0.5 line-clamp-2 wrap-anywhere text-body text-text-primary">
              <Destacado trechos={destacarCasamentos(trecho, debounced)} />
            </span>
          )}
        </span>
      </Opcao>
    );
  });
}

function LinhaDeCanal({ channel, query }: { channel: SearchChannelHit; query: string }) {
  const Icon = channel.type === "voice" ? Volume2 : Hash;
  return (
    <>
      <Icon size={20} strokeWidth={2} aria-hidden="true" className="mx-1.5 shrink-0 text-text-tertiary" />
      <span className="min-w-0 truncate text-body text-text-primary" title={channel.name}>
        <Destacado trechos={destacarNome(channel.name, query)} />
      </span>
      {/* O Enter aqui entra na chamada, e não só abre: a linha diz antes. */}
      {channel.type === "voice" && (
        <span className="ml-auto shrink-0 self-center text-meta text-text-tertiary">Canal de voz</span>
      )}
    </>
  );
}

function LinhaDePessoa({ pessoa, query }: { pessoa: PessoaAchada; query: string }) {
  const { membro, nome, handle } = pessoa;
  // Quem tem apelido pode ter sido achado pelo nome: sem ele à vista, o resultado parece engano.
  const outroNome = membro?.nickname !== undefined ? membro.displayName : undefined;
  return (
    <>
      <Avatar
        name={nome}
        color={membro?.avatarColor ?? "role-neutral"}
        rgb={membro?.avatarRgb}
        imageId={membro?.avatarImageId}
        size="md"
        presence={membro?.presence}
        presenceRingClass="border-surface-primary"
      />
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 truncate text-body text-text-primary" title={nome}>
          <Destacado trechos={destacarNome(nome, query)} />
        </span>
        {outroNome !== undefined && (
          <span className="min-w-0 truncate text-meta text-text-secondary" title={outroNome}>
            <Destacado trechos={destacarNome(outroNome, query)} />
          </span>
        )}
        {/* §6.1 L-5 — achar "Ana" na busca e não saber qual: o `handle` separa. */}
        {membro?.collision === true ? (
          <MarcaDeNomeRepetido handle={handle} />
        ) : (
          <span className="shrink-0 text-meta text-text-tertiary">
            <Destacado trechos={destacarNome(handle, query)} />
          </span>
        )}
      </span>
    </>
  );
}

/** No formato do que vem: avatar, a linha de quem disse e a do trecho. */
function Procurando() {
  return (
    <div role="status" className="space-y-0.5 pt-6">
      <span className="sr-only">Buscando…</span>
      {["w-2/3", "w-5/6", "w-1/2"].map((largura) => (
        <div key={largura} className="flex gap-3 px-2 py-2">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2 py-0.5">
            <Skeleton className="h-3 w-40" />
            <Skeleton className={cn("h-4", largura)} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Aviso({
  icon,
  titulo,
  texto,
  children,
}: {
  icon: LucideIcon;
  titulo: string;
  texto: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn(children != null && "pb-8")}>
      <EmptyState icon={icon} title={titulo}>
        {texto}
      </EmptyState>
      {children != null && <div className="-mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

function NadaEncontrado({ debounced, comFiltros, canalDoEscopo, onLimparFiltros, onBuscarEmTudo }: SearchResultsProps) {
  const termo = debounced.trim();
  const onde = canalDoEscopo === undefined ? "" : ` em #${canalDoEscopo}`;
  return (
    <Aviso
      icon={SearchX}
      titulo={termo === "" ? `Nada encontrado${onde} com estes filtros` : `Nada encontrado${onde} para “${termo}”`}
      texto={comFiltros ? "Tente remover um filtro." : "Confira a grafia ou tente outra palavra."}
    >
      {comFiltros && (
        <Button variant="secondary" size="sm" onClick={onLimparFiltros}>
          Limpar filtros
        </Button>
      )}
      {canalDoEscopo !== undefined && (
        <Button variant="secondary" size="sm" onClick={onBuscarEmTudo}>
          Buscar em toda a comunidade
        </Button>
      )}
    </Aviso>
  );
}
