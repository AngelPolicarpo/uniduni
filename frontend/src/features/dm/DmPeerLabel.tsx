import type { ReactNode } from "react";
import { Avatar } from "../../components/ui/Avatar";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { aparenciaDoPar, corDoPar, nomeDoContato, origemDoNome } from "./dmRegras";
import { useEmComum, useNomeLocalDoContato } from "./useNomeDoContato";
import type { AvatarSize } from "../../components/ui/Avatar";
import type { DmPeerRef } from "../../ipc/dto";

/**
 * O par, com o **`handle` sempre ao lado do nome** (U-33).
 *
 * §31.16.3 não declara `collision`, e não precisa: numa conversa de dois não há conjunto
 * em que colidir. O `handle` de §6.1 fica junto mesmo assim, porque a mitigação (a) de
 * **L-5** vale aqui mais forte — o nome de exibição é escolhido pelo próprio par, e o que
 * o amarra à chave que eu já tenho é o `handle`.
 *
 * Com `conversationId`, o nome exibido é o **nome do contato** que eu dei (emenda de
 * 2026-09-13), quando houver. O `handle` não muda, e o nome que o par escolheu continua a
 * um passar de cursor, na `DicaDoNome` que envolve a linha.
 *
 * Emenda de 2026-12-10 — sem nome escolhido na conversa (o pedido que eu mandei e ainda não
 * foi aceito), o nome vem da primeira comunidade em comum, e não dos 8 caracteres da chave.
 */
export interface DmPeerLabelProps {
  peer: DmPeerRef;
  /** A conversa do par — é por ela que o nome local é procurado. */
  conversationId?: string;
  size?: AvatarSize;
  /**
   * O handle na linha do nome (cabeçalho, onde há largura) ou embaixo dele (a coluna de 240px).
   * Lado a lado na coluna os dois se cortavam: "Bia C…" com "@byxk-8…", e um handle pela metade
   * não identifica ninguém.
   */
  layout?: "inline" | "stacked" | "lista";
  /** O que divide a linha com o nome — a hora, na lista. */
  aoLado?: ReactNode;
  /** Uma linha a mais, embaixo: "Em comum: …" no cabeçalho, a prévia na lista. */
  subtitulo?: ReactNode;
  /** Conversa bloqueada (U-33): a foto apaga, e o texto continua legível. */
  apagado?: boolean;
  className?: string;
}

export function DmPeerLabel({
  peer,
  conversationId,
  size = "md",
  layout = "inline",
  aoLado,
  subtitulo,
  apagado = false,
  className,
}: DmPeerLabelProps) {
  const nomeLocal = useNomeLocalDoContato(conversationId);
  const emComum = useEmComum(peer.key);
  const nome = nomeDoContato(peer, nomeLocal, emComum);
  const empilhado = layout !== "inline";
  const naLista = layout === "lista";
  const handle = <span className="shrink-0 text-meta text-text-tertiary">{peer.handle}</span>;
  return (
    <span className={cn("flex min-w-0", naLista ? "items-center gap-3" : empilhado ? "items-start gap-2" : "items-center gap-2", className)}>
      <Avatar
        name={nome}
        color={corDoPar(peer.avatarColor)}
        {...aparenciaDoPar(peer)}
        size={size}
        className={cn(empilhado && !naLista && "mt-0.5", apagado && "opacity-50 grayscale")}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span
            data-nome
            className={cn("truncate text-body-emphasis", apagado ? "text-text-secondary" : "text-text-primary")}
          >
            {nome}
          </span>
          {" "}
          {!empilhado && handle}
          {aoLado}
        </span>
        {empilhado && handle}
        {" "}
        {subtitulo}
      </span>
    </span>
  );
}

export interface DicaDoNomeProps {
  peer: DmPeerRef;
  conversationId: string;
  /** O estado por extenso, quando a linha só tem lugar para a forma curta. */
  estado?: string | undefined;
  side: "right" | "top" | "bottom";
  className?: string;
  children: ReactNode;
}

/**
 * A dica do botão que leva o `DmPeerLabel`: o nome inteiro, quando ele não coube (§18), e o que a
 * linha não mostra, isto é, de onde o nome veio e o estado por extenso. É um balão só para a linha
 * toda, que também abre com o foco do teclado: um `title` num trecho dela abriria outro por cima.
 */
export function DicaDoNome({ peer, conversationId, estado, side, className, children }: DicaDoNomeProps) {
  const nomeLocal = useNomeLocalDoContato(conversationId);
  const emComum = useEmComum(peer.key);
  const alem = [origemDoNome(peer, nomeLocal, emComum), estado].filter(Boolean);
  return (
    <Tooltip
      label={[nomeDoContato(peer, nomeLocal, emComum), ...alem].join(" · ")}
      soSeCortado={alem.length === 0}
      side={side}
      {...(className !== undefined ? { className } : {})}
    >
      {children}
    </Tooltip>
  );
}
