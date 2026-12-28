// @vitest-environment jsdom
/**
 * D12 — o diálogo de expulsar, banir e aplicar timeout: diz a consequência inteira antes, sem supor
 * o gênero de ninguém, aplica uma vez só e, na recusa, fica aberto com o que foi digitado.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  modBan: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  modKick: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  modTimeout: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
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

import type { Community, Member } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useToastStore } from "../../../store/toastStore";
import { ModerationDialog, type ModerationKind } from "../ModerationDialog";

const C = "c1";
const EVA = "ee".repeat(32);
const inicial = { comunidade: useCommunityStore.getState(), toast: useToastStore.getState() };

function semear(status = "connected") {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: { id: C, name: "Oficina", iconColor: "accent", categoryIds: [], roleIds: [], connection: { status, peers: 1 } } as unknown as Community },
      order: [C],
      membersByCommunity: { [C]: [{ identityId: EVA, communityId: C, displayName: "Eva", handle: "@eva", avatarColor: "accent", roleIds: [], joinedAt: "", presence: "online", banned: false } as Member] },
    },
  });
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useToastStore.setState(inicial.toast, true);
  for (const f of Object.values(api)) f.mockReset().mockResolvedValue({ seq: 1 });
  semear();
});
afterEach(cleanup);

function abrir(kind: ModerationKind) {
  const onClose = vi.fn();
  render(
    <ModerationDialog kind={kind} communityId={C} targetId={EVA} targetLabel="Eva" byId="eu" onClose={onClose} />,
  );
  return onClose;
}
const botao = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const texto = () => document.body.textContent ?? "";
const avisos = () => useToastStore.getState().toasts.map((t) => t.message);

describe("diálogo de moderação", () => {
  it("banir diz tudo o que acontece: saída, mensagens que voltam ao revogar (U-15), convites (R-10) e o que fica (L-7)", () => {
    abrir("ban");
    expect(texto()).toContain("Eva sai da comunidade e não entra mais com esta identidade.");
    expect(texto()).toContain("As mensagens somem e voltam se você revogar o banimento.");
    expect(texto()).toContain("Os convites que criou param de valer.");
    expect(texto()).toContain("O que já chegou ao computador de Eva continua lá");
    expect(texto()).toContain("A pessoa ainda pode voltar com outra identidade e um novo convite.");
  });

  it.each<[ModerationKind, string, string]>([
    ["ban", "Banir da comunidade", "Você baniu Eva"],
    ["kick", "Expulsar da comunidade", "Você expulsou Eva"],
    ["timeout", "Aplicar timeout", "Timeout aplicado em Eva"],
  ])("%s não supõe o gênero de ninguém, nem no diálogo nem no aviso", async (kind, acao, aviso) => {
    abrir(kind);
    const antes = texto();
    await act(async () => botao(acao).click());
    expect(avisos()).toEqual([aviso]);
    expect(`${antes} ${aviso}`).not.toMatch(/\b(ele|ela|dele|dela|banid[oa]|expuls[oa])\b/i);
  });

  it("dois cliques aplicam uma vez só, e o diálogo não fecha no meio", async () => {
    let responder = (_v: unknown) => undefined as void;
    api.modBan.mockReturnValueOnce(new Promise((r) => { responder = r; }));
    const onClose = abrir("ban");
    fireEvent.change(screen.getByRole("textbox", { name: /Motivo/ }), { target: { value: " Spam " } });
    const banir = botao("Banir da comunidade");
    act(() => {
      banir.click();
      banir.click();
    });
    expect(api.modBan).toHaveBeenCalledTimes(1);
    expect(api.modBan).toHaveBeenCalledWith({ communityId: C, targetKey: EVA, reason: "Spam" });
    fireEvent.click(screen.getByRole("button", { name: /Fechar/ }));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => responder({ seq: 1 }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a recusa fica no diálogo, em palavras e com o motivo digitado; o código não aparece", async () => {
    api.modKick.mockRejectedValueOnce(new IpcCommandError({ code: "E_HIERARCHY", message: "" } as never));
    const onClose = abrir("kick");
    fireEvent.change(screen.getByRole("textbox", { name: /Motivo/ }), { target: { value: "Ofensas" } });
    await act(async () => botao("Expulsar da comunidade").click());
    expect(screen.getByRole("alert").textContent).toBe("Eva tem cargo igual ou acima do seu.");

    api.modKick.mockRejectedValueOnce(new IpcCommandError({ code: "E_BUSY", message: "" } as never));
    await act(async () => botao("Expulsar da comunidade").click());
    expect(screen.getByRole("alert").textContent).toMatch(/^O Uniduni ainda está ocupado/);
    expect(texto()).not.toMatch(/E_[A-Z]+/);
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox", { name: /Motivo/ }) as HTMLTextAreaElement).value).toBe("Ofensas");
  });

  it("timeout com o relógio fora do lugar: diz que é a hora, e não \"algum campo\"", async () => {
    api.modTimeout.mockRejectedValueOnce(new IpcCommandError({ code: "E_VALIDATION", field: "until", message: "" } as never));
    abrir("timeout");
    await act(async () => botao("Aplicar timeout").click());
    expect(screen.getByRole("alert").textContent).toBe(
      "O relógio deste computador parece errado. Acerte a data e a hora e tente de novo.",
    );
  });

  it("com a conta em uso noutro computador, o botão desliga e o motivo está escrito; sem ninguém online, não", () => {
    semear("elsewhere");
    abrir("timeout");
    expect(botao("Aplicar timeout").disabled).toBe(true);
    expect(texto()).toContain("Você está usando esta conta em outro computador.");
    cleanup();
    semear("alone");
    abrir("timeout");
    expect(botao("Aplicar timeout").disabled).toBe(false);
  });
});
