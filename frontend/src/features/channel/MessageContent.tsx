import { useShallow } from "zustand/react/shallow";
import { CorpoDaMensagem } from "../mensagens/CorpoDaMensagem";
import { selectMemberLabel, selectRole, useCommunityStore, useFindMember } from "../../store/communityStore";
import type { Message } from "../../domain/types";

/**
 * "@Ana Torres", "@Moderador", "@everyone" — o texto exato que vira pill no
 * corpo da mensagem. Sai dos ids em `message.mentions`, não de heurística
 * sobre o texto: quem foi mencionado é dado, não adivinhação.
 */
function useMentionTokens(message: Message, communityId: string): string[] {
  const findMember = useFindMember();
  return useCommunityStore(
    useShallow((state) => {
      const tokens: string[] = [];
      for (const id of message.mentions) {
        if (id === "everyone") {
          tokens.push("@everyone");
          continue;
        }
        const member = findMember(communityId, id);
        if (member) {
          const currentLabel = selectMemberLabel(state, communityId, id);
          tokens.push(`@${currentLabel}`);
          if (member.displayName && member.displayName !== currentLabel) {
            tokens.push(`@${member.displayName}`);
          }
        }
        const role = selectRole(state, id);
        if (role) {
          tokens.push(`@${role.name}`);
        }
      }
      return tokens;
    }),
  );
}

export interface MessageContentProps {
  message: Message;
  communityId: string;
}

/** O corpo da mensagem do canal: o comum (`CorpoDaMensagem`) com as menções desta comunidade. */
export function MessageContent({ message, communityId }: MessageContentProps) {
  const mencoes = useMentionTokens(message, communityId);
  return <CorpoDaMensagem texto={message.content} mencoes={mencoes} editada={message.edited} />;
}
