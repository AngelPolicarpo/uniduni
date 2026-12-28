import { useTypingIn } from "../../store/messageStore";
import { useFindMember, useLocalMemberId, rotuloDoMembro } from "../../store/communityStore";

/** Cabe em uma linha, inclusive na coluna da thread: com muita gente, só quantas são. */
function quemDigita(nomes: readonly string[]): string {
  if (nomes.length === 1) return `${nomes[0]} está digitando…`;
  if (nomes.length > 3) return `${nomes.length} pessoas estão digitando…`;
  return `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)} estão digitando…`;
}

/**
 * A linha do "digitando…", do canal e da conversa direta, com os pontos animados de §17.
 *
 * Não ocupa altura: desenha sobre o respiro do fim da lista. Dentro do fluxo ela encolhia a lista,
 * e a mensagem que a pessoa estava lendo subia e descia a cada vez que alguém começava ou parava.
 */
export function LinhaDeDigitando({ nomes }: { nomes: readonly string[] }) {
  return (
    <div className="pointer-events-none relative h-0">
      <p className="absolute bottom-0.5 left-0 flex max-w-full items-center gap-1.5 rounded-full bg-surface-elevated px-2 text-meta text-text-secondary">
        <span className="flex shrink-0 items-end gap-0.5" aria-hidden="true">
          {[0, 1, 2].map((ponto) => (
            <span
              key={ponto}
              className="size-1 animate-conn-pulse rounded-full bg-text-secondary"
              style={{ animationDelay: `${ponto * 200}ms` }}
            />
          ))}
        </span>
        <span className="truncate">{quemDigita(nomes)}</span>
      </p>
    </div>
  );
}

/**
 * "X está digitando…" (§9, 2.1) — rodapé do canal, acima do composer.
 *
 * `typing.changed` (§15.5) traz o conjunto inteiro de quem digita no canal. A pessoa daqui sai dele:
 * com a conta aberta em dois computadores, ela leria o próprio nome no rodapé.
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
  return <LinhaDeDigitando nomes={names} />;
}
