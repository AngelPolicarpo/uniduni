// @vitest-environment jsdom
/**
 * O cartão de perfil e o menu de uma pessoa (§8, 1.4): quem já saiu, o que se pode fazer com
 * quem está, e o que a tela diz enquanto a escrita não volta ou quando ela não pode sair daqui.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoiceStore } from "../../../store/voiceStore";
import "../../../testes/dialogoJsdom";
import type { Community, Member, Role } from "../../../domain/types";
import { api } from "../../../ipc/api";
import type { MemberDetail } from "../../../ipc/dto";
import { IpcCommandError } from "../../../ipc/frames";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useModerationStore } from "../../../store/moderationStore";

// Depois de cada escrita o cartão relê a lista de membros; aqui quem a muda é o teste.
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarMembros: async () => {},
}));

import { MemberContextMenu } from "../MemberContextMenu";
import { ProfilePopover } from "../ProfilePopover";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);

const comunidade = {
  id: C, name: "Oficina", iconColor: "accent", isFounder: true, memberCount: 2,
  categoryIds: [], roleIds: ["topo", "mod", "eventos", "base"], connection: { status: "connected", peers: 2 },
} as Community;
const cargo = (id: string, name: string, position: number, outros: Partial<Role> = {}) =>
  ({ id, communityId: C, name, color: "role-blue", position, permissions: [], ...outros }) as unknown as Role;
const cargos = {
  topo: cargo("topo", "Direção", 3, {
    permissions: ["manage_roles", "timeout_members", "kick_members", "ban_members", "voice_mute_others", "voice_speak"],
  }),
  mod: cargo("mod", "Moderação", 2),
  eventos: cargo("eventos", "Eventos", 1),
  base: cargo("base", "Membro", 0, { isDefault: true }),
};
const pessoa = (identityId: string, displayName: string, roleIds: string[]): Member => ({
  identityId, communityId: C, displayName, handle: `@${displayName.toLowerCase()}`, avatarColor: "accent",
  roleIds, joinedAt: "2026-01-12T12:00:00.000Z", presence: "online", banned: false,
});
const detalhe = (outros: Partial<MemberDetail> = {}) =>
  ({ key: BIA, displayName: "Bia Costa", handle: "@bia1-bia1", avatarColor: "1", collision: false, banned: false, ...outros }) as MemberDetail;

function comunidadeCom(membros: Member[] | undefined, outros: Partial<Community> = {}) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: { ...comunidade, ...outros } },
      roles: cargos,
      ...(membros === undefined ? {} : { membersByCommunity: { [C]: membros } }),
      euId: EU,
    } as never,
  });
}
const eu = pessoa(EU, "Ana", ["topo", "base"]);
const bia = pessoa(BIA, "Bia", ["base"]);

function cartao(identityId = BIA, inCall = false) {
  render(
    <ProfilePopover communityId={C} identityId={identityId} anchor={new DOMRect(10, 10, 10, 10)} onClose={() => {}} inCall={inCall} />,
  );
}
function itensDoMenu(inCall = false): string[] {
  render(
    <MemberContextMenu communityId={C} identityId={BIA} open onClose={() => {}} onOpenProfile={() => {}} ponto={{ x: 1, y: 1 }} inCall={inCall} />,
  );
  return screen.getAllByRole("menuitem").map((item) => item.textContent ?? "");
}

beforeEach(() => {
  useIdentityStore.setState({
    identity: { id: EU, handle: "@ana", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
  comunidadeCom([eu, bia]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useCommunityStore.setState(useCommunityStore.getInitialState(), true);
  useDmStore.setState(useDmStore.getInitialState(), true);
  useIdentityStore.setState(useIdentityStore.getInitialState(), true);
  useVoiceStore.setState(useVoiceStore.getInitialState(), true);
});

describe("quem não está mais na comunidade", () => {
  it.each([
    [false, "Esta pessoa não faz mais parte desta comunidade"],
    [true, "Esta pessoa foi banida desta comunidade"],
  ])("tem cartão, com o nome que o núcleo guarda (banido: %s)", async (banned, frase) => {
    comunidadeCom([eu]);
    vi.spyOn(api, "member").mockResolvedValue(detalhe({ banned }));
    cartao();
    expect(await screen.findByText("Bia Costa")).toBeTruthy();
    expect(screen.getByText("@bia1-bia1")).toBeTruthy();
    expect(screen.getByText(frase)).toBeTruthy();
    // Nem data de entrada, nem ação que o núcleo recusaria.
    expect(screen.queryByText(/Entrou em/)).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("se nem o núcleo conhece a pessoa, fica o identificador, que sai da chave", async () => {
    comunidadeCom([eu]);
    vi.spyOn(api, "member").mockRejectedValue(new Error("E_NOT_FOUND"));
    cartao();
    expect(await screen.findByText("Membro desconhecido")).toBeTruthy();
    expect(screen.getByText("@qexv-qexv")).toBeTruthy();
  });

  it("antes de a lista de membros chegar, o cartão não afirma que a pessoa saiu", async () => {
    comunidadeCom(undefined);
    vi.spyOn(api, "member").mockResolvedValue(detalhe());
    cartao();
    expect(await screen.findByText("Bia Costa")).toBeTruthy();
    expect(screen.queryByText(/não faz mais parte/)).toBeNull();
  });

  it("o menu só oferece o que funciona: antes, pedir conversa, expulsar e banir não faziam nada", () => {
    comunidadeCom([eu]);
    expect(itensDoMenu()).toEqual(["Ver perfil"]);
    cleanup();
    useDmStore.setState({
      conversas: [{
        conversationId: "x", state: "accepted", sync: "synced", unread: { count: 0 },
        peer: { key: BIA, displayName: "Bia", handle: "@bia", avatarColor: 2 },
      }],
    });
    expect(itensDoMenu()).toEqual(["Ver perfil", "Enviar mensagem"]);
  });
});

it("quem saiu antes de ser banido ainda pode ser: as mensagens ficaram, e com um convite a pessoa voltaria (R-28)", async () => {
  comunidadeCom([eu]);
  vi.spyOn(api, "member").mockResolvedValue(detalhe({ canBan: true }));
  const banir = vi.spyOn(api, "modBan").mockResolvedValue({ seq: 1 });
  cartao();
  // Expulsar, dar timeout e cargo não alcançam quem não está.
  fireEvent.click(await screen.findByRole("button", { name: "Banir" }));
  expect(screen.queryByRole("button", { name: /Expulsar|timeout|cargo/i })).toBeNull();
  const dialogo = screen.getByRole("dialog", { name: "Banir Bia Costa?" });
  expect(dialogo.textContent).toContain("Bia Costa @qexv-qexv");
  expect(dialogo.textContent).toContain("Bia Costa não entra mais com esta identidade.");
  expect(dialogo.textContent).not.toContain("sai da comunidade");
  fireEvent.click(screen.getByRole("button", { name: "Banir da comunidade" }));
  await waitFor(() => expect(banir).toHaveBeenCalledWith({ communityId: C, targetKey: BIA }));
});

describe("quem está em timeout", () => {
  const emTimeout = (until: number) =>
    useModerationStore.setState({
      timeouts: [{ communityId: C, identityId: BIA, label: "Bia", byId: EU, at: "2026-01-12T12:00:00.000Z", until }],
    });
  afterEach(() => useModerationStore.setState(useModerationStore.getInitialState(), true));

  it("o cartão diz até quando, e o botão passa a remover", async () => {
    emTimeout(Date.now() + 60_000);
    const remover = vi.spyOn(api, "modRemoveTimeout").mockResolvedValue({ seq: 1 });
    cartao();
    expect(screen.getByText(/^Em timeout até/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Aplicar timeout" })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remover timeout" })));
    expect(remover).toHaveBeenCalledWith({ communityId: C, targetKey: BIA });
  });

  it("o menu também, e vencido volta a oferecer aplicar", () => {
    emTimeout(Date.now() + 60_000);
    expect(itensDoMenu().find((item) => item.includes("timeout"))).toMatch(/^Remover timeoutVale até/);
    cleanup();
    emTimeout(Date.now() - 1);
    expect(itensDoMenu()).toContain("Aplicar timeout");
  });
});

it("a data de entrada sai no formato do resto do aplicativo (§8 1.4, §5.10)", () => {
  cartao();
  expect(screen.getByText("Entrou em 12 jan 2026")).toBeTruthy();
});

it("em comunidade encerrada, nem o cartão nem o menu oferecem moderar", () => {
  comunidadeCom([eu, bia], { endedAt: 1 });
  cartao();
  expect(screen.queryByRole("button", { name: /Atribuir cargo|Aplicar timeout|Expulsar|Banir/ })).toBeNull();
  cleanup();
  expect(itensDoMenu()).toEqual(["Ver perfil", "Enviar pedido de conversa"]);
});

it("na chamada, cartão e menu seguem a mesma ordem: conversar, a chamada, moderar", () => {
  useVoiceStore.setState({ channelId: "voz", communityId: C });
  cartao(BIA, true);
  expect(screen.getAllByRole("button").map((botao) => botao.textContent)).toEqual([
    "Enviar pedido de conversa",
    "Silenciar nesta chamada",
    "Fixar como principal",
    "Atribuir cargo",
    "Aplicar timeout",
    "Expulsar",
    "Banir",
  ]);
  cleanup();
  expect(itensDoMenu(true).map((item) => item.replace("Só a própria pessoa pode reativar o microfone.", ""))).toEqual([
    "Ver perfil",
    "Enviar pedido de conversa",
    "Silenciar nesta chamada",
    "Gerenciar na voz",
    "Aplicar timeout",
    "Expulsar",
    "Banir",
  ]);
});

describe("as escritas do cartão", () => {
  it("um cargo por vez: o segundo clique antes da resposta desfazia o primeiro", async () => {
    let responder: () => void = () => {};
    const gravar = vi.spyOn(api, "memberSetRoles").mockImplementation(
      () => new Promise((resolver) => (responder = () => resolver({ seq: 1, appliedRoleIds: [] } as never))),
    );
    cartao();
    fireEvent.click(screen.getByRole("button", { name: "Atribuir cargo" }));
    const moderacao = screen.getByRole("button", { name: /Moderação/ });
    const eventos = screen.getByRole("button", { name: /Eventos/ });
    fireEvent.click(moderacao);
    expect(moderacao.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(eventos);
    expect(gravar).toHaveBeenCalledTimes(1);

    comunidadeCom([eu, { ...bia, roleIds: ["base", "mod"] }]);
    await act(async () => responder());
    fireEvent.click(eventos);
    expect(gravar).toHaveBeenLastCalledWith({ communityId: C, targetKey: BIA, roleIds: ["base", "mod", "eventos"] });
  });

  it("um cargo além do limite: a frase fala da pessoa, e não da comunidade (R-26)", async () => {
    vi.spyOn(api, "memberSetRoles").mockRejectedValue(new IpcCommandError({ code: "E_LIMIT_EXCEEDED", message: "" } as never));
    cartao();
    fireEvent.click(screen.getByRole("button", { name: "Atribuir cargo" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Eventos/ })));
    expect(screen.getByRole("alert").textContent).toBe("Esta pessoa já tem o máximo de cargos. Retire um para dar outro.");
  });

  it("com a conta em uso noutro computador, o que muda a comunidade fica desligado, com o motivo escrito", () => {
    comunidadeCom([eu, bia], { connection: { status: "elsewhere", peers: 0 } });
    cartao();
    for (const nome of ["Atribuir cargo", "Aplicar timeout", "Expulsar", "Banir"])
      expect(screen.getByRole<HTMLButtonElement>("button", { name: nome }).disabled).toBe(true);
    expect(screen.getByText("Você está usando esta conta em outro computador.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Enviar pedido de conversa" }).disabled).toBe(false);
    cleanup();
    cartao(EU);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Editar apelido/ }).disabled).toBe(true);
    expect(screen.getByText("Você está usando esta conta em outro computador.")).toBeTruthy();
    cleanup();
    comunidadeCom([eu, bia], { connection: { status: "alone", peers: 0 } });
    cartao();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Banir" }).disabled).toBe(false);
  });

  it("salvar ou desistir do apelido devolve o foco ao botão que abriu o campo", async () => {
    vi.spyOn(api, "memberSetNickname").mockResolvedValue({ seq: 1 } as never);
    cartao(EU);
    const editar = () => screen.getByRole("button", { name: /Editar apelido/ });
    fireEvent.click(editar());
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(document.activeElement).toBe(editar());

    fireEvent.click(editar());
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Aninha" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(document.activeElement).toBe(editar()));
    expect(api.memberSetNickname).toHaveBeenCalledExactlyOnceWith({ communityId: C, nickname: "Aninha" });
  });
});
