/**
 * As threads de outras pessoas que a página do canal revela.
 *
 * O que se afirma: quem diz qual mensagem abriu a thread é o núcleo. Uma thread antiga tem a dela
 * fora da página, e eleger a menor da página ancorava o "N respostas" numa resposta. As já
 * conhecidas não são reemitidas (sobrescrever reverteria o assentamento da temporária local), e
 * mensagem fora de thread não revela nenhuma.
 */

import { describe, expect, it } from "vitest";
import type { MessageDto } from "../../ipc/dto";
import { threadsDaPagina } from "../adaptadores";

const CANAL = "ch-1";

const dto = (id: string, thread?: { threadId: string; rootMessageId: string }): MessageDto =>
  ({ id, channelId: CANAL, reactions: [], ...(thread === undefined ? {} : { thread }) }) as unknown as MessageDto;
const daT1 = { threadId: "t1", rootMessageId: "raiz-fora-da-pagina" };

describe("threadsDaPagina — a thread que o canal revela e a store não conhece", () => {
  it("a mensagem que a abriu é a que o núcleo diz, mesmo fora da página", () => {
    expect(threadsDaPagina([dto("r3", daT1), dto("r7", daT1)], {})).toEqual({
      t1: { id: "t1", rootMessageId: "raiz-fora-da-pagina", channelId: CANAL },
    });
  });

  it("thread já conhecida não é reemitida — assentarThreadReal é quem manda na local", () => {
    expect(threadsDaPagina([dto("r1", daT1)], { t1: { id: "t1", rootMessageId: "outra", channelId: CANAL } })).toEqual({});
  });

  it("mensagem fora de thread não revela nenhuma", () => {
    expect(threadsDaPagina([dto("r1"), dto("r2")], {})).toEqual({});
  });
});
