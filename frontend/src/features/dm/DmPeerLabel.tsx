import { Avatar } from "../../components/ui/Avatar";
import { cn } from "../../lib/cn";
import { aparenciaDoPar, corDoPar, nomeDoContato, temNomeProprio } from "./dmRegras";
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
 * um passar de cursor: renomear é dar nome, não esconder quem a pessoa diz ser.
 *
 * Emenda de 2026-12-10 — sem nome escolhido na conversa (o pedido que eu mandei e ainda não
 * foi aceito), o nome vem da primeira comunidade em comum, e não dos 8 caracteres da chave.
 */
export interface DmPeerLabelProps {
  peer: DmPeerRef;
  /** A conversa do par — é por ela que o nome local é procurado. */
  conversationId?: string;
  size?: AvatarSize;
  /** Uma linha só (lista) ou nome em cima e handle embaixo (cabeçalho). */
  layout?: "inline" | "stacked";
  /** Uma linha a mais, sob o nome — "Em comum: …" no cabeçalho e no pedido. */
  subtitulo?: string | null;
  className?: string;
}

export function DmPeerLabel({
  peer,
  conversationId,
  size = "md",
  layout = "inline",
  subtitulo,
  className,
}: DmPeerLabelProps) {
  const nomeLocal = useNomeLocalDoContato(conversationId);
  const emComum = useEmComum(peer.key);
  const nome = nomeDoContato(peer, nomeLocal, emComum);
  const origem =
    nome === peer.displayName
      ? null
      : temNomeProprio(peer)
        ? `Nome que a pessoa usa: ${peer.displayName}`
        : nomeLocal === undefined && emComum?.[0] !== undefined
          ? `Nome que a pessoa usa em ${emComum[0].name}`
          : null;
  const linhaDoNome = (
    <span className={cn("flex min-w-0", layout === "stacked" ? "flex-col" : "items-baseline gap-1.5")}>
      <span
        className="truncate text-body-emphasis text-text-primary"
        {...(origem !== null ? { title: origem } : {})}
      >
        {nome}
      </span>
      {" "}
      <span className="truncate text-meta text-text-tertiary">{peer.handle}</span>
    </span>
  );
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <Avatar name={nome} color={corDoPar(peer.avatarColor)} {...aparenciaDoPar(peer)} size={size} />
      {subtitulo ? (
        <span className="flex min-w-0 flex-col">
          {linhaDoNome}{" "}
          <span className="truncate text-caption text-text-tertiary">{subtitulo}</span>
        </span>
      ) : (
        linhaDoNome
      )}
    </span>
  );
}
