// @vitest-environment jsdom
/**
 * "Fulano está digitando…" (§9, 2.1) em uma linha só. Com muita gente ele escrevia todos os nomes,
 * quebrava em duas linhas e empurrava a lista de mensagens.
 */

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel } from "../../../domain/types";
import { useMessageStore } from "../../../store/messageStore";
import { Composer } from "../Composer";
import { LinhaDeDigitando } from "../TypingIndicator";

afterEach(cleanup);

it.each([
  [["Bia"], "Bia está digitando…"],
  [["Bia", "Caio"], "Bia e Caio estão digitando…"],
  [["Bia", "Caio", "Nina"], "Bia, Caio e Nina estão digitando…"],
  [["Bia", "Caio", "Nina", "Leo"], "4 pessoas estão digitando…"],
  [["Bia", "Caio", "Nina", "Leo", "Rui", "Sofi", "Tomás", "Lia"], "8 pessoas estão digitando…"],
])("%j", (nomes, texto) => {
  render(<LinhaDeDigitando nomes={nomes} />);
  expect(screen.getByText(texto)).toBeTruthy();
});

it("com a thread aberta ao lado, o aviso fica só no canal: o host não diz em qual das duas a pessoa escreve", () => {
  const canal = { id: "ch1", communityId: "c1", name: "geral", type: "text", myPermissions: ["send_messages"] } as unknown as Channel;
  useMessageStore.setState({ typingByChannel: { ch1: ["bb".repeat(32)] } });
  render(
    <>
      <section aria-label="Canal"><Composer channel={canal} /></section>
      <section aria-label="Thread"><Composer channel={canal} threadId="t1" placeholder="Responder na thread" /></section>
    </>,
  );
  const em = (lugar: string) => within(screen.getByRole("region", { name: lugar })).queryAllByText("Alguém está digitando…").length;
  expect([em("Canal"), em("Thread")]).toEqual([1, 0]);
});
