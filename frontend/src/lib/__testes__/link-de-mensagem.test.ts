/**
 * B77 — o link de mensagem que o produto copia é o de §3.5, e aponta para a mensagem certa.
 *
 * Antes era `https://p2p.app/m/<json>`: inerte no app (a rota `/m/:code` era inalcançável),
 * com os ids legíveis e um domínio que ninguém do projeto possui — a prévia de um app de
 * mensagens entregava os ids a um servidor alheio sem ninguém clicar.
 */

import { describe, expect, it } from "vitest";
import { alvoDoLinkDoCanal, linkDeMensagem } from "../messageLink";
import type { Message } from "../../domain/types";

// A comunidade em base64url e o id da mensagem em Crockford, como em app/src/main/deeplink.ts.
const RE_MSG = /^uniduni:\/\/m\/([A-Za-z0-9_-]{43}[0-9A-HJKMNP-TV-Z]{26})$/;
const REF = "BwcH".repeat(10) + "Bwc" + "0123456789ABCDEFGHJKMNPQRS";

function msg(seq: number | undefined, sobre: Partial<Message> = {}): Message {
  return {
    id: `m-${seq ?? "bolha"}`,
    ...(seq !== undefined ? { seq, ref: `${REF.slice(0, -6)}${String(seq).padStart(6, "0")}` } : {}),
    channelId: "c",
    authorId: "a",
    content: "x",
    timestamp: new Date(0).toISOString(),
    edited: false,
    pinned: false,
    reactions: [],
    attachments: [],
    mentions: [],
    deliveryState: "sent",
    ...sobre,
  };
}

describe("o link copiado é o deep link de §3.5", () => {
  it("casa a gramática que o main aceita, e não sai do app", () => {
    const link = linkDeMensagem(REF);
    expect(link).toMatch(RE_MSG);
    expect(link.match(RE_MSG)?.[1]).toBe(REF);
    expect(link).not.toContain("p2p.app");
    expect(link.startsWith("https://")).toBe(false);
  });
});

describe("Copiar link do canal — o alvo", () => {
  it("a primeira não lida pela posição no log, não pela posição na página", () => {
    const pagina = [msg(10), msg(11), msg(12), msg(13)];
    expect(alvoDoLinkDoCanal(pagina, 12)?.id).toBe("m-12");
  });

  it("sem não lida, a mais recente", () => {
    expect(alvoDoLinkDoCanal([msg(10), msg(11)], undefined)?.id).toBe("m-11");
  });

  it("não lida apagada passa para a seguinte; bolha sem MSGREF não é alvo", () => {
    const pagina = [msg(10), msg(11, { deleted: true }), msg(12), msg(undefined)];
    expect(alvoDoLinkDoCanal(pagina, 11)?.id).toBe("m-12");
    expect(alvoDoLinkDoCanal(pagina, undefined)?.id).toBe("m-12");
  });

  it("sem nenhuma mensagem com link, não há alvo — o item some", () => {
    expect(alvoDoLinkDoCanal([msg(undefined)], undefined)).toBeUndefined();
    expect(alvoDoLinkDoCanal([], 3)).toBeUndefined();
  });
});
