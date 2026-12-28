// @vitest-environment jsdom
/**
 * O botão que abre o seletor de emoji também o fecha, nos quatro lugares que o usam. O seletor
 * fechava no `pointerdown` de fora, e o `click` do mesmo gesto o abria de novo: clicar no botão
 * uma segunda vez não fazia nada visível.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";
import type { Channel, Message, Role } from "../../../domain/types";
import type { DmMessageDto } from "../../../ipc/dto";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { DmMessageRow } from "../../dm/DmMessageRow";
import { CaixaDeMensagem } from "../CaixaDeMensagem";
import { MessageRow } from "../MessageRow";

const EU = "aa".repeat(32);
const inicial = useCommunityStore.getState();

beforeEach(() => {
  useCommunityStore.setState(inicial, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      channels: { ch1: { id: "ch1", communityId: "c1", myPermissions: ["send_messages", "add_reactions"] } as unknown as Channel },
      roles: { r1: { id: "r1", communityId: "c1", name: "Membro", isDefault: true, permissions: ["add_reactions"] } as unknown as Role },
      membersByCommunity: { c1: [{ identityId: EU, communityId: "c1", displayName: "Ana", roleIds: ["r1"] }] as never },
      euId: EU,
    },
  } as never);
});
afterEach(cleanup);

function Caixa() {
  const campo = useRef<HTMLTextAreaElement>(null);
  return <CaixaDeMensagem campo={campo} rotulo="Escrever" valor="" onMudar={() => {}} onEnviar={() => {}} podeEnviar={false} />;
}

const noCanal = {
  id: "m1", seq: 1, channelId: "ch1", authorId: EU, content: "oi", timestamp: "2026-12-07T12:00:00.000Z",
  edited: false, pinned: false, reactions: [{ emoji: "🎉", userIds: [EU] }], attachments: [], mentions: [], deliveryState: "sent",
} as unknown as Message;
const naConversa = {
  id: "m1", ordSum: 1, conversationId: "cc", author: { key: EU, displayName: "Ana", handle: "@ana", avatarColor: 1 },
  content: "oi", ts: 1_700_000_000_000, clockSkewed: false, ackAhead: false, authorSeq: 1, reactions: [], deleted: false,
} as unknown as DmMessageDto;

it.each([
  ["na caixa", "Emoji", () => <Caixa />],
  ["na barra da mensagem", "Reagir", () => <MessageRow message={noCanal} communityId="c1" groupStart readOnly={false} onReply={() => {}} />],
  ["na fileira de reações", "Adicionar reação", () => <MessageRow message={noCanal} communityId="c1" groupStart readOnly={false} onReply={() => {}} />],
  ["na conversa direta", "Reagir", () => <DmMessageRow mensagem={naConversa} agrupada={false} agora={0} />],
])("%s", (_onde, nome, tela) => {
  render(tela());
  const botao = screen.getByRole("button", { name: nome });
  const clicar = (alvo: Element) => {
    fireEvent.pointerDown(alvo);
    fireEvent.click(alvo);
  };
  const seletor = () => screen.queryByRole("dialog", { name: "Escolher emoji" });

  clicar(botao);
  expect(seletor()).toBeTruthy();
  clicar(botao);
  expect(seletor()).toBeNull();
  clicar(botao);
  expect(seletor()).toBeTruthy();
  clicar(document.body);
  expect(seletor()).toBeNull();
});
