// @vitest-environment jsdom
/**
 * A chamada vista da lista de canais. A sala em que se está quase não se distinguia das outras,
 * e quem falava, estava mudo ou transmitia só se via abrindo a grade.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Community, Member, VoiceParticipant } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { ChannelListItem } from "../ChannelListItem";

const C = "c1";
const comunidade = {
  id: C,
  name: "Clã Teste",
  iconColor: "accent",
  hostPeerId: "chave-do-host",
  categoryIds: [],
  roleIds: [],
  connectionHealth: { hostStatus: "online" },
} as unknown as Community;
const membro = (id: string) =>
  ({ identityId: id, communityId: C, displayName: id, handle: `@${id}`, avatarColor: "accent", roleIds: [] }) as unknown as Member;
const sala = {
  id: "v1",
  communityId: C,
  categoryId: "k1",
  type: "voice",
  name: "Estúdio",
  unreadCount: 0,
  pendingMentions: 0,
  voiceParticipantIds: ["Caio", "Bia"],
} as unknown as Channel;
const participante = (identityId: string, patch: Partial<VoiceParticipant> = {}): VoiceParticipant => ({
  identityId,
  speaking: false,
  muted: false,
  deafened: false,
  cameraOn: false,
  sharingScreen: false,
  connectionToMe: "ok",
  ...patch,
});

const inicial = { comunidade: useCommunityStore.getState(), voz: useVoiceStore.getState() };
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useVoiceStore.setState(inicial.voz, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      channels: { v1: sala },
      membersByCommunity: { [C]: ["Caio", "Bia", "Leo", "Eu"].map(membro) },
      euId: "Eu",
    },
  });
});
afterEach(cleanup);

const nomes = () =>
  screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent?.replace(/^\s+/, ""));
const montar = () => render(<ul><ChannelListItem channel={sala} active={false} /></ul>);

it("na chamada, a sala diz que estou nela e cada pessoa diz o que está fazendo", () => {
  useVoiceStore.setState({
    channelId: "v1",
    localId: "Eu",
    participants: [
      participante("Caio", { speaking: true }),
      participante("Bia", { muted: true, deafened: true }),
      participante("Leo", { sharingScreen: true, cameraOn: true, muted: true }),
      participante("Eu", { connectionToMe: "failed" }),
    ],
  });
  montar();
  const lista = nomes();
  expect(lista[0]).toContain("Estúdio, você está nesta chamada");
  expect(lista).toContainEqual(expect.stringMatching(/^Caio, falando$/));
  expect(lista).toContainEqual(expect.stringMatching(/^Bia, áudio desligado$/));
  expect(lista).toContainEqual(expect.stringMatching(/^Leo, compartilhando a tela, câmera ligada, microfone desligado$/));
  expect(lista).toContainEqual(expect.stringMatching(/^Eu, sem conexão com você$/));
});

it("de fora, a lista só diz quem está: o que cada um faz não chega aqui", () => {
  useVoiceStore.setState({ channelId: "outra", participants: [participante("Caio", { speaking: true })] });
  montar();
  expect(nomes()).toEqual(expect.arrayContaining(["Caio", "Bia"]));
  expect(nomes()[0]).not.toContain("você está nesta chamada");
});
