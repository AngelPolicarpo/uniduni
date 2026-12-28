import type { Message } from "../domain/types";

/**
 * Link de mensagem — `uniduni://m/<MSGREF>` (`backend-v2.md` §3.5; emenda de 2026-11-30,
 * B77).
 *
 * O MSGREF é do núcleo (`MessageDto.ref`, §15.6.1), e a interface não o monta sozinha. A forma
 * nativa é a que o sistema operacional abre (§3.5), como a do link de convite (`linkDeConvite`):
 * nenhum servidor é consultado por ela.
 */
export function linkDeMensagem(ref: string): string {
  return `uniduni://m/${ref}`;
}

/**
 * §8 1.1.1 — "Copiar link do canal" aponta para a primeira mensagem não lida, ou para a mais
 * recente quando não há não lida; sem nenhuma que tenha link, o item some.
 *
 * A não lida é achada pela posição no log (`firstUnreadSeq`, a mesma âncora do divisor de
 * §6), não pela posição na página: a conta `mensagens.length − unreadCount` apontava para a
 * mensagem errada sempre que a primeira não lida estava fora da janela de 50, ou quando havia
 * bolhas da sessão no fim. Mensagem apagada e bolha sem MSGREF não servem de alvo — o link de
 * uma apagada abre "não existe mais".
 */
export function alvoDoLinkDoCanal(
  mensagens: readonly Message[],
  firstUnreadSeq: number | undefined,
): Message | undefined {
  const candidatas = mensagens.filter((m) => m.ref !== undefined && m.deleted !== true && m.seq !== undefined);
  if (firstUnreadSeq !== undefined) {
    const naoLida = candidatas.find((m) => (m.seq as number) >= firstUnreadSeq);
    if (naoLida !== undefined) return naoLida;
  }
  return candidatas[candidatas.length - 1];
}
