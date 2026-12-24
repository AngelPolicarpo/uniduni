import { useShallow } from "zustand/react/shallow";
import { useCommunityStore, selectMemberLabel } from "../../store/communityStore";
import { useMessageStore, useReatores } from "../../store/messageStore";
import { BarraDeReacoes, ChipDeReacao } from "../mensagens/Reacoes";
import { quemReagiu } from "../mensagens/quemReagiu";
import type { Message, Reaction } from "../../domain/types";

interface ReactionChipProps {
  reaction: Reaction;
  messageId: string;
  channelId: string;
  communityId: string;
  mine: boolean;
  canReact: boolean;
  parado?: string | undefined;
  onToggle: () => void;
}

/**
 * Chip de uma reação. O tooltip diz QUEM reagiu — e quem reagiu é resposta de
 * `query.reactors` (§15.6, DR-47), pedida quando o ponteiro chega ao chip.
 *
 * `Reaction.userIds` não serve: §15.6.1 põe no fio só `{emoji, count, mine}`, e o
 * adaptador preenche a lista no máximo com a própria chave. O tooltip que lia
 * essa lista anunciava " reagiu com 👍" — sem nome nenhum — sempre que a reação
 * era de outra pessoa.
 */
function ReactionChip({
  reaction,
  messageId,
  channelId,
  communityId,
  mine,
  canReact,
  parado,
  onToggle,
}: ReactionChipProps) {
  const hidratarReatores = useMessageStore((state) => state.hidratarReatores);
  const reatores = useReatores(messageId, reaction.emoji);
  const names = useCommunityStore(
    useShallow((state) =>
      (reatores?.identityIds ?? []).map((id) => selectMemberLabel(state, communityId, id)),
    ),
  );

  const quem = quemReagiu(reaction.emoji, names.length > 0 ? (reatores?.total ?? 0) : reaction.count, names);

  return (
    <ChipDeReacao
      emoji={reaction.emoji}
      contagem={reaction.count}
      minha={mine}
      rotulo={canReact && parado !== undefined ? `${quem}. ${parado}` : quem}
      podeReagir={canReact && parado === undefined}
      aoAlternar={onToggle}
      aoApontar={() => hidratarReatores(channelId, messageId, reaction.emoji)}
    />
  );
}

export interface ReactionBarProps {
  message: Message;
  /** Resolve o apelido de quem reagiu, que é por comunidade (§8, 1.4). */
  communityId: string;
  /** Id da identidade local dentro desta comunidade. */
  localMemberId: string;
  canReact: boolean;
  /** Por que não dá para reagir agora, sendo que a permissão deixa. */
  parado?: string | undefined;
  onToggle: (emoji: string) => void;
}

/**
 * Reações da mensagem (§6, §9 2.1) — chip com emoji e contagem, destacado
 * quando a identidade local reagiu. Clicar alterna.
 */
export function ReactionBar({
  message,
  communityId,
  localMemberId,
  canReact,
  parado,
  onToggle,
}: ReactionBarProps) {
  if (message.reactions.length === 0) return null;

  return (
    <BarraDeReacoes podeReagir={canReact} parado={parado} aoReagir={onToggle}>
      {message.reactions.map((reaction) => (
        <ReactionChip
          key={reaction.emoji}
          reaction={reaction}
          messageId={message.id}
          channelId={message.channelId}
          communityId={communityId}
          mine={reaction.userIds.includes(localMemberId)}
          canReact={canReact}
          parado={parado}
          onToggle={() => onToggle(reaction.emoji)}
        />
      ))}
    </BarraDeReacoes>
  );
}
