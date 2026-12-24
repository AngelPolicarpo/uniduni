import type { CSSProperties, ReactNode, Ref } from "react";
import { Avatar, type AvatarProps } from "../../components/ui/Avatar";
import type { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { cn } from "../../lib/cn";
import { formatClock, formatFullTimestamp, formatMessageTimestamp } from "../../lib/format";

type Gesto = ReturnType<typeof useGestoDeContexto>;

export interface AutorDaMensagem {
  nome: string;
  avatar: Pick<AvatarProps, "color" | "rgb" | "imageId">;
  /** A cor do cargo, no canal. */
  classe?: string;
  estilo?: CSSProperties | undefined;
  /** O que o nome sozinho não diz, no `title`: o identificador, na conversa direta. */
  dica?: string;
  /** O avatar e o nome abrem o cartão da pessoa; ausente nas minhas da conversa direta. */
  aoAbrir?: ((ancora: DOMRect) => void) | undefined;
  /** Nome acessível do botão do avatar: "Ver perfil de Bia". */
  rotuloDoAvatar?: string;
  gesto?: Gesto;
  /** Ao lado do nome: a marca de nome repetido (§6.1, L-5). */
  marca?: ReactNode;
}

export interface LinhaDaMensagemProps {
  /** Âncora no DOM. O canal e a thread ao lado podem mostrar a mesma mensagem. */
  id: string;
  mensagemId: string;
  autor: AutorDaMensagem;
  enviadaEm: Date;
  /** Só a primeira do bloco repete avatar, nome e carimbo; as outras mostram a hora no hover e no foco do teclado. */
  inicioDeGrupo: boolean;
  /** Destaque breve de quem chega por busca, link ou citação. */
  destacada?: boolean;
  /** O fundo quando não há destaque. */
  fundo?: string;
  className?: string | false | undefined;
  ref?: Ref<HTMLElement>;
  gesto: Gesto;
  /** Acima do nome: "Fixado" e "respondendo a …". */
  acima?: ReactNode;
  acoes?: ReactNode;
  /** O corpo e o que vem abaixo dele. */
  children: ReactNode;
}

/**
 * A anatomia de uma mensagem (§6, §9 2.1): a mesma no canal, na thread e na conversa direta. O que
 * é de um só lugar (cargo, fixado, entrega) entra pelas aberturas.
 */
export function LinhaDaMensagem({
  id,
  mensagemId,
  autor,
  enviadaEm,
  inicioDeGrupo,
  destacada = false,
  fundo = "hover:bg-surface-elevated/30 focus-visible:bg-surface-elevated/30 has-focus-visible:bg-surface-elevated/30",
  className,
  ref,
  gesto,
  acima,
  acoes,
  children,
}: LinhaDaMensagemProps) {
  const { nome, aoAbrir } = autor;
  const avatar = <Avatar name={nome} {...autor.avatar} size="md" />;
  const abrir =
    aoAbrir && ((evento: React.MouseEvent<HTMLElement>) => aoAbrir(evento.currentTarget.getBoundingClientRect()));

  return (
    <article
      id={id}
      data-mensagem={mensagemId}
      tabIndex={-1}
      aria-label={`${nome}, ${formatMessageTimestamp(enviadaEm)}`}
      aria-describedby={`${id}-corpo`}
      ref={ref}
      {...gesto}
      className={cn(
        "group relative flex gap-3 px-4 py-0.5",
        // Com o foco: a lista recorta o contorno de fora, e a margem livra a barra de ações, que
        // fica acima da linha, e o botão de voltar ao fim, que fica sobre a base da lista.
        "scroll-my-14 focus-visible:-outline-offset-2",
        "transition-colors duration-(--duration-fast) ease-out",
        inicioDeGrupo && "mt-4 first:mt-0",
        destacada ? "bg-accent-muted-bg" : fundo,
        className,
      )}
    >
      <div className="w-8 shrink-0">
        {!inicioDeGrupo ? (
          <span
            className="hidden pt-0.5 text-caption tabular-nums text-text-tertiary group-hover:block group-focus-visible:block group-has-focus-visible:block"
            title={formatFullTimestamp(enviadaEm)}
          >
            {formatClock(enviadaEm)}
          </span>
        ) : abrir ? (
          <button
            type="button"
            onClick={abrir}
            {...autor.gesto}
            aria-label={autor.rotuloDoAvatar}
            className="mt-0.5 rounded-full"
          >
            {avatar}
          </button>
        ) : (
          <span className="mt-0.5 block">{avatar}</span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        {acima}
        {inicioDeGrupo && (
          <p className="flex items-baseline gap-2">
            {abrir ? (
              <button
                type="button"
                onClick={abrir}
                {...autor.gesto}
                title={autor.dica}
                className={cn(
                  "min-w-0 truncate text-body-emphasis hover:underline",
                  autor.classe ?? "text-text-primary",
                )}
                style={autor.estilo}
              >
                {nome}
              </button>
            ) : (
              <span title={autor.dica} className="min-w-0 truncate text-body-emphasis text-text-primary">
                {nome}
              </span>
            )}
            {autor.marca}
            <time
              dateTime={enviadaEm.toISOString()}
              title={formatFullTimestamp(enviadaEm)}
              className="shrink-0 text-meta tabular-nums text-text-tertiary"
            >
              {formatMessageTimestamp(enviadaEm)}
            </time>
          </p>
        )}
        <div id={`${id}-corpo`}>{children}</div>
      </div>

      {acoes}
    </article>
  );
}
