// @vitest-environment jsdom
/**
 * `frontend.md` §10 3.3 — o log fala de gente e não de código, os filtros consultam o log inteiro,
 * e revogar ou remover acontece uma vez só, com o motivo quando não dá.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  auditLog: vi.fn(async (_arg: unknown): Promise<unknown> => ({ items: [] })),
  modRevokeBan: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  modRemoveTimeout: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
}));
vi.mock("../../../ipc/api", async (original) => ({
  ...(await original<typeof import("../../../ipc/api")>()),
  api: new Proxy(
    {},
    { get: (_alvo, nome: string) => (api as unknown as Record<string, unknown>)[nome] ?? vi.fn(async () => null) },
  ),
}));
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarModeracao: vi.fn(async () => undefined),
  sincronizarMembros: vi.fn(async () => undefined),
}));

import type { Community, Member, ModerationAction, Role } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { motivoDaRecusa } from "../../../live/recusas";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useModerationStore } from "../../../store/moderationStore";
import { useToastStore } from "../../../store/toastStore";
import { ACOES_DO_LOG } from "../logDeAuditoria";
import { ModerationTab } from "../ModerationTab";

const C = "c1";
const EU = "aa".repeat(32);
const comunidade = (status = "connected") =>
  ({ id: C, name: "Oficina", iconColor: "accent", connection: { status, peers: 1 } }) as unknown as Community;
const entrada = (id: string, type: string, extra: Partial<ModerationAction> = {}) =>
  ({ id, communityId: C, type, targetId: "t", targetLabel: "Alvo", authorId: EU, authorLabel: "Ana", timestamp: new Date().toISOString(), ...extra }) as ModerationAction;
const ban = (id: string, label: string) => ({ communityId: C, identityId: id, label, byId: EU, byLabel: "Ana", at: new Date().toISOString() });

const inicial = { comunidade: useCommunityStore.getState(), moderacao: useModerationStore.getState(), toast: useToastStore.getState() };
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useModerationStore.setState(inicial.moderacao, true);
  useToastStore.setState(inicial.toast, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: { ...comunidade(), roleIds: ["mod"], categoryIds: [] } as unknown as Community },
      order: [C],
      roles: { mod: { id: "mod", name: "Moderação", color: "role-blue", position: 2, permissions: ["view_audit_log", "ban_members", "timeout_members"], mentionable: false, memberCount: 1 } as Role },
      membersByCommunity: { [C]: [{ identityId: EU, communityId: C, displayName: "Ana", handle: "@a", avatarColor: "accent", roleIds: ["mod"], joinedAt: "", presence: "online", banned: false } as Member] },
      euId: EU,
    },
  });
  for (const f of Object.values(api)) f.mockReset();
  api.auditLog.mockResolvedValue({ items: [] });
  api.modRevokeBan.mockResolvedValue({ seq: 1 });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Abre a aba e deixa a primeira leitura voltar. */
async function abrir(aba?: RegExp, status?: string) {
  await act(async () => {
    render(<ModerationTab community={comunidade(status)} />);
  });
  if (aba) fireEvent.click(screen.getByRole("tab", { name: aba }));
}
const linhas = () => screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
const botao = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const campo = (name: string) => screen.getByRole("combobox", { name }) as HTMLSelectElement;
const filtrar = (name: string, value: string) =>
  act(async () => {
    fireEvent.change(campo(name), { target: { value } });
  });
const clicar = (name: string) =>
  act(async () => {
    fireEvent.click(botao(name));
  });
/** Um banimento como `query.auditLog` o entrega; o alvo leva o nome do registro. */
const doFio = (id: string, at: number) => ({ id, seq: at, type: "ban", by: { key: EU, handle: "@a" }, byLabel: "Ana", targetLabel: `${id} `, at });

describe("log de auditoria", () => {
  it("cada tipo tem frase própria, e nenhuma linha mostra o nome interno da ação", async () => {
    const tipos = Object.keys(ACOES_DO_LOG);
    useModerationStore.setState({ auditLog: [...tipos, "algoNovoDoFuturo"].map((t, i) => entrada(`e${i}`, t, { targetLabel: "alvo" })) });
    await abrir();
    const textos = linhas();
    expect(textos).toHaveLength(tipos.length + 1);
    expect(new Set(textos).size).toBe(textos.length);
    for (const [i, tipo] of [...tipos, "algoNovoDoFuturo"].entries()) {
      expect(textos[i], tipo).toMatch(/^Ana \S+/);
      // "ban" cabe em "baniu", e "timeout" é a palavra da tela: o que não pode é o nome em código.
      expect(textos[i], tipo).not.toMatch(/[a-z][A-Z]|\([a-z]+\)/);
    }
    expect(textos.at(-1)).toContain("Ana fez algo que esta versão do Uniduni ainda não sabe descrever");
  });

  it("os verbos são os do glossário: mensagem se apaga, cargo se exclui", async () => {
    useModerationStore.setState({ auditLog: [entrada("a", "deleteMessage"), entrada("b", "deleteRole"), entrada("c", "revokeInvite")] });
    await abrir();
    const [mensagem, cargo, convite] = linhas();
    expect(mensagem).toContain("Ana apagou uma mensagem de Alvo");
    expect(cargo).toContain("Ana excluiu o cargo Alvo");
    // O alvo de um convite é uma chave: não diz nada a ninguém.
    expect(convite).not.toContain("Alvo");
  });

  it("o filtro consulta o log inteiro, e não só o que já foi carregado", async () => {
    useModerationStore.setState({ auditLog: [entrada("a", "createChannel")], auditCursor: "do-log" });
    api.auditLog.mockResolvedValueOnce({ items: [{ id: "antigo", type: "ban", by: { key: EU, handle: "@a" }, byLabel: "Ana", targetLabel: "Eva", at: 1 }], nextCursor: "do-filtro" });
    await abrir();
    await filtrar("Ação", "ban");
    expect(api.auditLog).toHaveBeenCalledWith({ communityId: C, type: "ban" });
    expect(linhas()).toHaveLength(1);
    expect(linhas()[0]).toContain("baniu Eva");

    // A página seguinte é a do filtro.
    api.auditLog.mockResolvedValueOnce({ items: [{ id: "mais", type: "ban", by: { key: EU, handle: "@a" }, byLabel: "Ana", targetLabel: "Rui", at: 0 }] });
    await act(async () => {
      fireEvent.click(botao("Carregar mais"));
    });
    expect(api.auditLog).toHaveBeenLastCalledWith({ communityId: C, type: "ban", cursor: "do-filtro" });
    expect(linhas()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });

  it("consulta que falha diz que falhou, em vez de \"nenhum registro\"", async () => {
    api.auditLog.mockRejectedValueOnce(new Error("caiu"));
    await abrir();
    await filtrar("Ação", "kick");
    expect(screen.getByRole("alert").textContent).toBe("Não foi possível consultar o log agora.");
    await act(async () => {
      fireEvent.click(botao("Tentar de novo"));
    });
    expect(screen.getByText("Nenhum registro com estes filtros")).toBeTruthy();
  });

  it("ação, responsável e período se somam numa consulta só, e a página seguinte a repete", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 15, 30), toFake: ["Date"] });
    await abrir();
    await filtrar("Ação", "ban");
    await filtrar("Responsável", EU);
    api.auditLog.mockResolvedValueOnce({ items: [doFio("b9", 9)], nextCursor: "p2" });
    await filtrar("Período", "today");
    // "Hoje" começa à meia-noite daqui, como na busca.
    const consulta = { communityId: C, type: "ban", byKey: EU, from: new Date(2026, 11, 23).getTime() };
    expect(api.auditLog).toHaveBeenLastCalledWith(consulta);

    // O relógio andou: a lista já aberta continua a mesma consulta.
    vi.setSystemTime(new Date(2026, 11, 24, 0, 5));
    await clicar("Carregar mais");
    expect(api.auditLog).toHaveBeenLastCalledWith({ ...consulta, cursor: "p2" });

    await filtrar("Período", "7d");
    expect(api.auditLog).toHaveBeenLastCalledWith({ ...consulta, from: new Date(2026, 11, 17, 0, 5).getTime() });
    await clicar("Limpar filtros");
    expect(["Ação", "Responsável", "Período"].map((n) => campo(n).value)).toEqual(["all", "all", "all"]);
    expect(document.activeElement).toBe(campo("Ação"));
  });

  it("o responsável é quem pode agir hoje ou já aparece no log, e nome repetido leva o identificador", async () => {
    const membro = (id: string, displayName: string, roleIds: string[]) =>
      ({ identityId: id, communityId: C, displayName, handle: `@${id}`, avatarColor: "accent", roleIds, joinedAt: "", presence: "online", banned: false }) as Member;
    useCommunityStore.setState((s) => ({
      remote: { ...s.remote, membersByCommunity: { [C]: [membro(EU, "Ana", ["mod"]), membro("b1", "Rui", ["mod"]), membro("c1", "Zeca", [])] } },
    }));
    useModerationStore.setState({ auditLog: [entrada("a", "ban", { authorId: "saiu", authorLabel: "Ana", authorHandle: "@saiu" })] });
    await abrir();
    const opcoes = () => [...campo("Responsável").options].map((o) => o.text);
    expect(opcoes()).toEqual(["Todas as pessoas", `Ana (@${EU})`, "Ana (@saiu)", "Rui"]);

    // Quem saiu continua escolhido mesmo quando o resultado não o traz.
    useModerationStore.setState({ auditLog: [] });
    await filtrar("Responsável", "saiu");
    expect(campo("Responsável").selectedOptions[0]?.text).toContain("Ana");
  });

  it("o que se fez há pouco e os outros ainda não confirmaram diz isso, e deixa de dizer", async () => {
    useModerationStore.setState({ auditLog: [entrada("b2", "ban", { confirming: true }), entrada("b1", "ban")] });
    await abrir();
    const avisa = () => linhas().map((l) => l.includes("Falta confirmar com os outros"));
    expect(avisa()).toEqual([true, false]);
    await act(async () => useModerationStore.setState({ auditLog: [entrada("b2", "ban"), entrada("b1", "ban")] }));
    expect(avisa()).toEqual([false, false]);
  });

  it("registro novo entra no topo sem jogar fora o que \"Carregar mais\" trouxe", async () => {
    useModerationStore.setState({ auditLog: [entrada("b4", "ban")] });
    await abrir();
    api.auditLog.mockResolvedValueOnce({ items: [doFio("b4", 4), doFio("b3", 3)], nextCursor: "p2" });
    await filtrar("Ação", "ban");
    api.auditLog.mockResolvedValueOnce({ items: [doFio("b2", 2), doFio("b1", 1)] });
    await clicar("Carregar mais");
    expect(linhas()).toHaveLength(4);

    api.auditLog.mockResolvedValueOnce({ items: [doFio("b5", 5), doFio("b4", 4)], nextCursor: "p2" });
    await act(async () => useModerationStore.setState({ auditLog: [entrada("b5", "ban"), entrada("b4", "ban")] }));
    expect(linhas().map((l) => l.match(/baniu (\S+)/)?.[1])).toEqual(["b5", "b4", "b3", "b2", "b1"]);
    // Já se tinha chegado ao fim: o botão não volta.
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });
});

describe("banidos e timeouts", () => {
  it("dois cliques revogam uma vez só, e o botão fica ocupado até a resposta", async () => {
    useModerationStore.setState({ bans: [ban("e1", "Eva"), ban("e2", "Rui")] });
    let responder = (_v: unknown) => undefined as void;
    api.modRevokeBan.mockReturnValueOnce(new Promise((r) => { responder = r; }));
    await abrir(/Banidos/);
    expect(linhas()[0]).toContain("Por Ana");
    const revogar = botao("Revogar banimento de Eva");
    act(() => {
      revogar.click();
      revogar.click();
    });
    expect(api.modRevokeBan).toHaveBeenCalledTimes(1);
    expect(api.modRevokeBan).toHaveBeenCalledWith({ communityId: C, targetKey: "e1" });
    expect(revogar.getAttribute("aria-busy")).toBe("true");
    expect(botao("Revogar banimento de Rui").disabled).toBe(true);
    await act(async () => responder({ seq: 1 }));
    expect(useToastStore.getState().toasts.at(-1)?.message).toBe("Banimento de Eva revogado. As mensagens voltam a aparecer.");
    expect(revogar.getAttribute("aria-busy")).toBeNull();
  });

  it("a recusa diz o motivo, e a linha continua lá", async () => {
    useModerationStore.setState({ bans: [ban("e1", "Eva")] });
    api.modRevokeBan.mockRejectedValueOnce(new IpcCommandError({ code: "E_BUSY", message: "" } as never));
    await abrir(/Banidos/);
    await act(async () => botao("Revogar banimento de Eva").click());
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ message: motivoDaRecusa("E_BUSY"), variant: "error" });
    expect(linhas()).toHaveLength(1);
  });

  it.each([
    ["com a conta em uso noutro computador, o motivo está escrito e o botão desligado", "elsewhere", true],
    ["sem ninguém online, dá para desfazer do mesmo jeito", "alone", false],
  ] as const)("%s", async (_nome, status, parada) => {
    useModerationStore.setState({ bans: [ban("e1", "Eva")] });
    await abrir(/Banidos/, status);
    expect(screen.queryByText("Você está usando esta conta em outro computador.") !== null).toBe(parada);
    expect(botao("Revogar banimento de Eva").disabled).toBe(parada);
  });

  it("o timeout que vence some da lista e da contagem", async () => {
    vi.useFakeTimers();
    const falta = (s: number, id: string, label: string) => ({ ...ban(id, label), until: Date.now() + s * 1000 });
    useModerationStore.setState({ timeouts: [falta(90, "t1", "Eva"), falta(7200, "t2", "Rui")] });
    await abrir(/Timeouts \(2\)/);
    expect(linhas()[0]).toContain("Termina em 1min 30s");
    expect(linhas()[1]).toContain("Termina em 2 h");
    await act(async () => {
      vi.advanceTimersByTime(91_000);
    });
    expect(screen.getByRole("tab", { name: "Timeouts (1)" })).toBeTruthy();
    expect(linhas()).toHaveLength(1);
    expect(linhas()[0]).toContain("Rui");
  });
});
