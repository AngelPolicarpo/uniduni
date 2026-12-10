import { useTypingIn } from "../../store/messageStore";
import { useFindMember, useLocalMemberId, rotuloDoMembro } from "../../store/communityStore";

/**
 * "X está digitando…" (§9, 2.1) — rodapé do canal, acima do composer, com
 * os pontos animados de §17.
 *
 * Quem alimenta este estado é `typing.changed` (§15.5), e o delta do host é o conjunto
 * INTEIRO de quem digita no canal, mandado igual a todo assinante (§17.6) — inclusive a quem
 * está digitando, que também assinou o canal que tem aberto. Sem tirar a identidade local,
 * quem escrevia lia o próprio nome no rodapé: "Ana está digitando…" para a Ana (B20).
 */
export function TypingIndicator({
  channelId,
  communityId,
}: {
  channelId: string;
  communityId: string;
}) {
  const findMember = useFindMember();
  const euId = useLocalMemberId(communityId).toLowerCase();
  const typingIds = useTypingIn(channelId).filter((id) => id.toLowerCase() !== euId);
  if (typingIds.length === 0) return null;

  const names = typingIds.map(
    (id) => {
      const m = findMember(communityId, id);
      return m ? rotuloDoMembro(m) : "Alguém";
    },
  );
  const label =
    names.length === 1
      ? `${names[0]} está digitando`
      : `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]} estão digitando`;

  return (
    <p className="mb-1 flex items-center gap-1 text-meta text-text-secondary">
      <span className="flex items-end gap-0.5" aria-hidden="true">
        {[0, 1, 2].map((dot) => (
          <span
            key={dot}
            className="size-1 animate-conn-pulse rounded-full bg-text-secondary"
            style={{ animationDelay: `${dot * 200}ms` }}
          />
        ))}
      </span>
      {label}…
    </p>
  );
}
