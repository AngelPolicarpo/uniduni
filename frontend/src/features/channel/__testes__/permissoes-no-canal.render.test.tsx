// @vitest-environment jsdom
/**
 * `frontend.md` §9 2.1 (emenda de 2026-12-11) — o gate das ações de canal lê o
 * `myPermissions` do canal (`backend-v2.md` §9.6, §15.6), e não a união dos cargos: o
 * composer, o anexo, `@everyone`, reagir, responder e fixar. Sem `myPermissions` (canal que
 * não passou por `query.structure`), vale a união dos cargos, como antes.
 */
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../composerAttachment", () => ({
  useAttachmentStaging: () => ({ anexo: null, anexar: vi.fn(), limpar: vi.fn() }),
}));
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarMensagens: vi.fn(async () => undefined),
  carregarMensagensAnteriores: vi.fn(async () => undefined),
  marcarCanalLido: vi.fn(),
  avisarQueEstouDigitando: vi.fn(),
}));

import type { Channel, Community, Message, Permission, Role } from "../../../domain/types";
import { ESPELHO_VAZIO, selectHasChannelPermission, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { ChannelView } from "../ChannelView";
import { ThreadPanel } from "../ThreadPanel";
import { Composer } from "../Composer";
import { MessageRow } from "../MessageRow";
import { useMentionCandidates } from "../mentions";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);

// Na comunidade, o cargo tem tudo de texto: o que muda é o canal.
const CARGO = {
  id: "r1",
  communityId: C,
  name: "Membro",
  position: 1,
  isDefault: true,
  permissions: ["send_messages", "attach_files", "add_reactions", "mention_everyone", "pin_messages"],
} as unknown as Role;

function canal(myPermissions?: Permission[]): Channel {
  return {
    id: "ch1",
    communityId: C,
    categoryId: "cat1",
    type: "text",
    name: "geral",
    unreadCount: 0,
    pendingMentions: 0,
    muted: false,
    speechMode: "free",
    queueTurnSeconds: 300,
    ...(myPermissions !== undefined ? { myPermissions } : {}),
  } as Channel;
}

const comunidade = { id: C, name: "Clã", iconColor: "accent", categoryIds: ["cat1"], roleIds: ["r1"], connectionHealth: { hostStatus: "online" } } as unknown as Community;

function montar(ch: Channel) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      order: [C],
      categories: { cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: [ch.id], collapsed: false } },
      channels: { [ch.id]: ch },
      roles: { r1: CARGO },
      membersByCommunity: {
        [C]: [EU, BIA].map((id) => ({
          identityId: id,
          communityId: C,
          displayName: id === EU ? "Ana" : "Bia",
          handle: id === EU ? "@aaaa-aaaa" : "@bbbb-bbbb",
          avatarColor: "accent",
          roleIds: ["r1"],
          joinedAt: "2026-12-01T00:00:00.000Z",
          presence: "online",
          banned: false,
        })) as never,
      },
      euId: EU,
    },
  } as never);
}

const mensagem = {
  id: "m1",
  seq: 1,
  channelId: "ch1",
  authorId: BIA,
  content: "oi",
  timestamp: new Date(Date.UTC(2026, 11, 7, 12, 0)).toISOString(),
  edited: false,
  pinned: false,
  reactions: [],
  attachments: [],
  mentions: [],
  deliveryState: "sent",
} as unknown as Message;

const inicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useIdentityStore.setState(inicial.identidade, true);
  useUiStore.setState(inicial.ui, true);
  useIdentityStore.setState({
    identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
});
afterEach(cleanup);

describe("§9 2.1 — ações da mensagem pelo canal", () => {
  it("sem reagir, responder e fixar no canal, os três somem; com eles, voltam", () => {
    montar(canal(["attach_files"]));
    render(<MessageRow message={mensagem} communityId={C} groupStart readOnly={false} onReply={() => {}} />);
    expect(screen.queryByRole("button", { name: "Reagir" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Responder" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    expect(screen.getAllByRole("menuitem").some((i) => i.textContent?.includes("Fixar mensagem"))).toBe(false);
    cleanup();
    montar(canal(["send_messages", "add_reactions", "pin_messages"]));
    render(<MessageRow message={mensagem} communityId={C} groupStart readOnly={false} onReply={() => {}} />);
    expect(screen.getByRole("button", { name: "Reagir" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Responder" })).toBeTruthy();
  });
});

describe("§9 2.1 — o composer pelo canal", () => {
  it("sem attach_files no canal, anexar some", () => {
    montar(canal(["send_messages"]));
    render(<Composer channel={canal(["send_messages"])} />);
    expect(screen.queryByRole("button", { name: "Anexar arquivo" })).toBeNull();
    cleanup();
    montar(canal(["send_messages", "attach_files"]));
    render(<Composer channel={canal(["send_messages", "attach_files"])} />);
    expect(screen.getByRole("button", { name: "Anexar arquivo" })).toBeTruthy();
  });

  it("sem send_messages no canal, o composer sai e o aviso diz por quê", () => {
    const ch = canal(["add_reactions"]);
    montar(ch);
    render(<ChannelView community={comunidade} channel={ch} onBack={() => {}} />);
    expect(screen.getByText("Você não pode enviar mensagens neste canal")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("nem a thread dele oferece onde responder", () => {
    const ch = canal(["add_reactions"]);
    montar(ch);
    useMessageStore.setState({
      remoteMessages: { [ch.id]: [{ ...mensagem, threadId: "t1" }] },
      remoteThreads: { t1: { id: "t1", rootMessageId: "m1", channelId: ch.id, replyIds: [], participantIds: [], unreadCount: 0 } },
    });
    render(<ThreadPanel channel={ch} rootMessageId="m1" readOnly={false} onClose={() => {}} />);
    expect(screen.getByText("Nenhuma resposta ainda")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("@everyone no autocomplete segue o mention_everyone do canal", () => {
    montar(canal(["send_messages"]));
    const sem = renderHook(() => useMentionCandidates(C, "ch1"));
    expect(sem.result.current.some((c) => c.kind === "everyone")).toBe(false);
    cleanup();
    montar(canal(["send_messages", "mention_everyone"]));
    const com = renderHook(() => useMentionCandidates(C, "ch1"));
    expect(com.result.current.some((c) => c.kind === "everyone")).toBe(true);
  });
});

describe("selectHasChannelPermission", () => {
  it("lê myPermissions; sem ele, a união dos cargos; sem canal, a comunidade", () => {
    montar(canal(["send_messages"]));
    const s = useCommunityStore.getState();
    expect(selectHasChannelPermission(s, C, "ch1", "attach_files")).toBe(false);
    expect(selectHasChannelPermission(s, C, null, "attach_files")).toBe(true);
    montar(canal());
    expect(selectHasChannelPermission(useCommunityStore.getState(), C, "ch1", "attach_files")).toBe(true);
  });

  it("com o afinador de cargo, a conta é local, pela lista que vale no canal", () => {
    montar({ ...canal(["send_messages", "attach_files"]), permissionsSynced: false, overwrites: [{ roleId: "r1", allow: [], deny: ["attach_files"] }] });
    useCommunityStore.getState().setLocalRoleOverride(C, ["r1"]);
    expect(selectHasChannelPermission(useCommunityStore.getState(), C, "ch1", "attach_files")).toBe(false);
    expect(selectHasChannelPermission(useCommunityStore.getState(), C, "ch1", "send_messages")).toBe(true);
  });
});
