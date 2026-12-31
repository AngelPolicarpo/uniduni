// @vitest-environment jsdom
/**
 * O convite dentro de uma mensagem (§9 2.1): o cartão com "Entrar" no canal e na conversa
 * direta, e a regra 3 de §3.5: nada é perguntado a quem hospeda antes do clique, e nada entra
 * antes da prévia.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";
import type { Message } from "../../../domain/types";
import { api } from "../../../ipc/api";
import type { DmMessageDto } from "../../../ipc/dto";
import { useSessao } from "../../../live/sessao";
import { useCommunityStore } from "../../../store/communityStore";
import { usePendingInviteStore } from "../../../store/inviteStore";
import { useUiStore } from "../../../store/uiStore";
import { MessageContent } from "../../channel/MessageContent";
import { DmMessageRow } from "../../dm/DmMessageRow";
import { CorpoDaMensagem } from "../../mensagens/CorpoDaMensagem";
import { JoinCommunityOverlay } from "../JoinCommunityOverlay";

vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  carregarComplemento: vi.fn(async () => undefined),
}));

const CODIGO = "BZD81HDNNATRJGQ5";
const LINK = `uniduni://join/${CODIGO}`;

const inicial = { ui: useUiStore.getState(), convite: usePendingInviteStore.getState(), remote: useCommunityStore.getState().remote };
beforeEach(() => {
  useCommunityStore.setState({ remote: inicial.remote });
  useUiStore.setState(inicial.ui, true);
  usePendingInviteStore.setState(inicial.convite, true);
  vi.restoreAllMocks();
});
afterEach(cleanup);

const texto = () => document.body.textContent ?? "";
const verConvite = () => screen.getByRole("button", { name: "Ver convite" });

describe("o cartão", () => {
  it("identifica o destino só quando o código foi criado aqui", () => {
    const resolver = vi.spyOn(api, "inviteResolve");
    useCommunityStore.setState({ remote: {
      ...inicial.remote,
      communities: {
        sala: {
          id: "sala", name: "Clube do livro", isFounder: true, iconColor: "accent", memberCount: 1,
          categoryIds: [], roleIds: [], connection: { status: "alone", peers: 0 },
          room: { leader: "ana", activity: 1, mutedVoice: [], mutedText: [] },
        },
      },
      invites: [{
        code: CODIGO, communityId: "sala", createdById: "ana", createdAt: "2026-12-01",
        invitePublicKey: "aa".repeat(32), uses: 0, revoked: false,
      }],
    } });
    const { rerender } = render(<CorpoDaMensagem texto={LINK} editada={false} />);
    expect(screen.getByRole("group", { name: "Convite para sala privada" }).textContent).toContain("Clube do livro");
    rerender(<CorpoDaMensagem texto="uniduni://join/1111111111111111" editada={false} />);
    expect(screen.getByRole("group", { name: "Convite do Uniduni" })).toBeTruthy();
    expect(texto()).not.toContain("Clube do livro");
    expect(resolver).not.toHaveBeenCalled();
  });

  it("aparece no canal e na conversa direta", () => {
    const { unmount } = render(
      <MessageContent message={{ content: LINK, mentions: [], edited: false } as unknown as Message} communityId="c1" />,
    );
    expect(verConvite()).toBeTruthy();
    unmount();

    const mensagem: DmMessageDto = {
      id: "m1",
      conversationId: "cc".repeat(32),
      author: { key: "bb".repeat(32), displayName: "Bia", handle: "@bia", avatarColor: 3 },
      content: LINK,
      ts: 1,
      deleted: false,
      reactions: [],
    } as never;
    render(<DmMessageRow mensagem={mensagem} agrupada={false} agora={2} />);
    expect(verConvite()).toBeTruthy();
  });

  it("toma o lugar do link sozinho; numa frase, o que foi escrito fica", () => {
    const { rerender } = render(<CorpoDaMensagem texto={` ${LINK}\n`} editada={false} />);
    expect(texto()).not.toContain(LINK);
    rerender(<CorpoDaMensagem texto={LINK} editada />);
    expect(texto()).toContain("(editado)");
    rerender(<CorpoDaMensagem texto={`entra aí ${LINK}`} editada={false} />);
    expect(texto()).toContain(`entra aí ${LINK}`);
    rerender(<CorpoDaMensagem texto={`[a do trabalho](${LINK})`} editada={false} />);
    expect(texto()).toContain("a do trabalho");
    expect(verConvite()).toBeTruthy();
  });

  it("no máximo três por mensagem, e nenhum sem convite", () => {
    const links = ["1", "2", "3", "4"].map((n) => `uniduni://join/${n.repeat(16)}`).join(" ");
    const { rerender } = render(<CorpoDaMensagem texto={links} editada={false} />);
    expect(screen.getAllByRole("button", { name: "Ver convite" })).toHaveLength(3);
    expect(texto()).toContain("4".repeat(16));
    rerender(<CorpoDaMensagem texto="oi" editada={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

it("só o clique pergunta a quem hospeda, e só a prévia entra", async () => {
  const resolver = vi.spyOn(api, "inviteResolve").mockResolvedValue({
    status: "ok",
    community: { id: "c1", name: "Oficina", iconColor: 2, memberCount: 1 },
    invitedBy: { key: "aa".repeat(32), displayName: "Ana", handle: "@ana" },
  });
  const entrarComunidade = vi.spyOn(useSessao.getState(), "entrarComunidade");
  // Sem sair da conversa: cancelar devolve a pessoa a ela.
  useUiStore.getState().abrirDm();
  render(<CorpoDaMensagem texto={LINK} editada={false} />);
  expect(resolver).not.toHaveBeenCalled();

  fireEvent.click(verConvite());
  expect(useUiStore.getState()).toMatchObject({ overlay: "join-community", joinSource: "mensagem", destino: "dm" });
  render(<JoinCommunityOverlay layout="modal" />);
  expect(await screen.findByRole("button", { name: "Entrar em Oficina" })).toBeTruthy();
  expect(resolver).toHaveBeenCalledExactlyOnceWith(CODIGO);
  expect(entrarComunidade).not.toHaveBeenCalled();
  expect(usePendingInviteStore.getState().pendingInviteCode).toBeNull();
});
