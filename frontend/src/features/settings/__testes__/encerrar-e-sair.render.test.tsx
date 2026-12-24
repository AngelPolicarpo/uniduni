// @vitest-environment jsdom
/**
 * `frontend.md` §10 3.1b, U-16/U-17/U-29 — as três saídas de uma comunidade: encerrar, sair e
 * excluir a cópia. Nenhuma acontece por um clique a mais, e a recusa aparece onde a pessoa está.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  communityEnd: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  communityLeave: vi.fn(async (_arg: unknown): Promise<unknown> => ({})),
  communityForget: vi.fn(async (_arg: unknown): Promise<unknown> => ({})),
  selfModeration: vi.fn(async (_arg: unknown): Promise<unknown> => ({ byLabel: "Rui Santos" })),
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
  sincronizarComunidades: vi.fn(async () => undefined),
}));

import type { Community, Permission, Role } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { motivoDaRecusa } from "../../../live/recusas";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useToastStore } from "../../../store/toastStore";
import { ModoHistorico } from "../../moderation/ModoHistorico";
import { CommunityDangerZone } from "../CommunityDangerZone";
import { nomeParaConferir, palavraParaEncerrar } from "../nomeParaConferir";

const C = "c1";
const EU = "aa".repeat(32);
const comunidade = (extra: Partial<Community> = {}) =>
  ({
    id: C,
    name: "Ateliê 🎨 São João",
    iconColor: "accent",
    isHostedByMe: true,
    categoryIds: [],
    roleIds: ["base"],
    memberCount: 13,
    connectionHealth: { hostStatus: "online" },
    ...extra,
  }) as unknown as Community;

const recusa = (code: string) => new IpcCommandError({ code, message: "" } as never);
const botao = (name: string) => screen.getAllByRole("button", { name }).at(-1) as HTMLButtonElement;
const clicar = async (alvo: HTMLElement) => {
  await act(async () => {
    fireEvent.click(alvo);
  });
};

const inicial = { comunidade: useCommunityStore.getState(), toast: useToastStore.getState() };
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useToastStore.setState(inicial.toast, true);
  for (const f of Object.values(api)) f.mockClear();
});
afterEach(cleanup);

describe("encerrar", () => {
  const abrir = () => {
    const onClose = vi.fn();
    render(<CommunityDangerZone community={comunidade()} semHost={false} onClose={onClose} />);
    fireEvent.click(botao("Encerrar comunidade"));
    return { onClose, campo: screen.getByLabelText("Digite “Ateliê 🎨 São João” para confirmar") as HTMLInputElement };
  };

  it("clicar de novo no mesmo lugar não encerra: falta digitar o nome", async () => {
    abrir();
    expect(botao("Encerrar comunidade").disabled).toBe(true);
    await clicar(botao("Encerrar comunidade"));
    expect(api.communityEnd).not.toHaveBeenCalled();
  });

  it("o nome vale sem acento, sem caixa e sem o emoji; nome de outra comunidade não", async () => {
    const { campo, onClose } = abrir();
    fireEvent.change(campo, { target: { value: "Ateliê" } });
    expect(botao("Encerrar comunidade").disabled).toBe(true);
    fireEvent.change(campo, { target: { value: "  atelie sao joao " } });
    await clicar(botao("Encerrar comunidade"));
    expect(api.communityEnd).toHaveBeenCalledTimes(1);
    expect(api.communityEnd).toHaveBeenCalledWith({ communityId: C });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("não promete que as pessoas perdem o histórico, porque não perdem (U-17)", () => {
    abrir();
    expect(screen.getByText("Isso desconecta todos os membros permanentemente. Não pode ser desfeito.")).toBeTruthy();
    expect(screen.getByText(/O que cada pessoa já recebeu continua legível/)).toBeTruthy();
    expect(screen.queryByText(/perde/)).toBeNull();
  });

  it("desistir no diálogo nativo não é erro, e o que foi digitado fica", async () => {
    api.communityEnd.mockRejectedValueOnce(recusa("E_CANCELLED"));
    const { campo, onClose } = abrir();
    fireEvent.change(campo, { target: { value: "Ateliê 🎨 São João" } });
    await clicar(botao("Encerrar comunidade"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(campo.value).toBe("Ateliê 🎨 São João");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("nome só de emoji pede a palavra encerrar", () => {
    expect(palavraParaEncerrar("🎨🎨")).toBe("encerrar");
    expect(nomeParaConferir("ENCERRAR ")).toBe(nomeParaConferir("encerrar"));
  });
});

describe("sair", () => {
  const eu = (permissions: Permission[]) =>
    useCommunityStore.setState({
      remote: {
        ...ESPELHO_VAZIO,
        communities: { [C]: comunidade({ isHostedByMe: false }) },
        order: [C],
        roles: { base: { id: "base", communityId: C, name: "Membros", position: 1, permissions, isDefault: true, color: "accent", mentionable: false, memberCount: 1 } as unknown as Role },
        membersByCommunity: { [C]: [{ identityId: EU, communityId: C, displayName: "Lia", handle: "@a", avatarColor: "accent", roleIds: ["base"], joinedAt: "", presence: "online", banned: false }] as never },
        euId: EU,
      },
    } as never);
  const abrir = () => {
    render(<CommunityDangerZone community={comunidade({ isHostedByMe: false })} semHost={false} onClose={() => undefined} />);
    fireEvent.click(botao("Sair da comunidade"));
  };

  it("quem pode convidar é avisado de que os convites dele param de valer (R-10)", () => {
    eu(["create_invite"]);
    abrir();
    expect(screen.getByText(/Os convites que você criou param de valer\./)).toBeTruthy();
  });

  it("quem não pode não lê sobre convites que não tem", () => {
    eu(["send_messages"]);
    abrir();
    expect(screen.queryByText(/convites que você criou/)).toBeNull();
  });
});

describe("perder o acesso", () => {
  it("o cabeçalho diz a causa, de quem foi a decisão e o motivo", async () => {
    api.selfModeration.mockResolvedValueOnce({ byLabel: "Rui Santos", reason: "Mensagens repetidas" });
    render(<ModoHistorico community={comunidade({ name: "Clube fechado", removedReason: "kicked" })} />);
    expect(await screen.findByText(/^Decisão de Rui Santos\. Motivo: Mensagens repetidas\./)).toBeTruthy();
    expect(screen.getByText("Seu acesso a Clube fechado foi encerrado por expulsão")).toBeTruthy();
  });
});

describe("excluir a cópia de uma comunidade que acabou", () => {
  it("a recusa aparece no diálogo, que continua aberto; depois dá para tentar de novo", async () => {
    api.communityForget.mockRejectedValueOnce(recusa("E_BUSY"));
    render(<ModoHistorico community={comunidade({ endedAt: Date.UTC(2026, 5, 14) } as never)} />);
    fireEvent.click(botao("Excluir cópia"));
    expect(screen.getByRole("dialog", { name: "Excluir a cópia de Ateliê 🎨 São João?" })).toBeTruthy();
    await clicar(botao("Excluir cópia"));
    expect(screen.getByRole("alert").textContent).toBe(motivoDaRecusa("E_BUSY"));
    await clicar(botao("Excluir cópia"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useToastStore.getState().toasts.at(-1)?.message).toBe("A cópia de Ateliê 🎨 São João foi excluída");
  });
});
