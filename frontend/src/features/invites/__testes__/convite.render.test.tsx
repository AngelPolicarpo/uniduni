// @vitest-environment jsdom
/**
 * B20 — render das telas de convite que §132.3, §132.8 e §133.3 corrigiram e deixaram
 * "função coberta, JSX não": a prévia de entrada (`JoinCommunityOverlay`) e a lista de
 * convites das configurações (`CommunityInvitesSection`).
 *
 * `desfechoDaRecusa` e `normalizeInviteCode` têm teste; aqui se prende o que a tela faz com a
 * resposta deles — a saída que não trava durante o resgate, o desfecho de §12.3 em vez do
 * código cru, o convite pendente consumido na abertura e o botão de copiar que só existe
 * quando há código para copiar.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";
import type { Community, Invite } from "../../../domain/types";
import { api } from "../../../ipc/api";
import type { InvitePreview } from "../../../ipc/dto";
import { IpcCommandError } from "../../../ipc/frames";
import { useSessao } from "../../../live/sessao";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { usePendingInviteStore } from "../../../store/inviteStore";
import { useUiStore } from "../../../store/uiStore";

vi.mock("../../../lib/copiar", () => ({ copiarTexto: vi.fn(async () => true) }));
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarConvites: vi.fn(async () => undefined),
}));

import { copiarTexto } from "../../../lib/copiar";
import { CommunityInvitesSection } from "../../settings/CommunityInvitesSection";
import { JoinCommunityOverlay } from "../JoinCommunityOverlay";

const CODIGO = "X7K2QM9FRT4BN8ZP";

const PREVIA_OK: InvitePreview = {
  status: "ok",
  community: { id: "c1", name: "Oficina", iconColor: 2, memberCount: 12 },
  invitedBy: { key: "aa".repeat(32), displayName: "Ana", handle: "@ana" },
};

function recusa(code: string, retryAfterMs?: number): IpcCommandError {
  return new IpcCommandError({ code, message: code, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) } as never);
}

const estadoInicial = {
  ui: useUiStore.getState(),
  convite: usePendingInviteStore.getState(),
  comunidade: useCommunityStore.getState(),
  sessao: useSessao.getState(),
};

beforeEach(() => {
  useUiStore.setState(estadoInicial.ui, true);
  usePendingInviteStore.setState(estadoInicial.convite, true);
  useCommunityStore.setState(estadoInicial.comunidade, true);
  useSessao.setState(estadoInicial.sessao, true);
  vi.restoreAllMocks();
  vi.mocked(copiarTexto).mockClear();
});
afterEach(cleanup);

/* ─── JoinCommunityOverlay ────────────────────────────────────────────────── */

function abrirPorLink(codigo: string) {
  usePendingInviteStore.getState().setPendingInvite(codigo);
  useUiStore.getState().openJoinCommunity("link");
  return render(<JoinCommunityOverlay layout="modal" />);
}

describe("prévia de convite (§132.3, §132.8)", () => {
  it("o convite pendente é consumido quando a tela abre, não quando ela fecha", async () => {
    vi.spyOn(api, "inviteResolve").mockResolvedValue(PREVIA_OK);
    abrirPorLink(CODIGO);
    expect(usePendingInviteStore.getState().pendingInviteCode).toBeNull();
    expect(await screen.findByText("Oficina")).toBeTruthy();
    expect(api.inviteResolve).toHaveBeenCalledWith(CODIGO);
  });

  it("link que não serve abre direto no desfecho inválido, sem perguntar ao host", () => {
    const resolve = vi.spyOn(api, "inviteResolve");
    abrirPorLink("uniduni://join/CURTO");
    expect(screen.getByText("Este convite não é válido ou expirou")).toBeTruthy();
    expect(resolve).not.toHaveBeenCalled();
  });

  it("durante o resgate, cancelar continua ativo e a tela diz que sair não desfaz", async () => {
    vi.spyOn(api, "inviteResolve").mockResolvedValue(PREVIA_OK);
    const resgate = new Promise<never>(() => {});
    useSessao.setState({ entrarComunidade: vi.fn(() => resgate) } as never);
    abrirPorLink(CODIGO);
    fireEvent.click(await screen.findByRole("button", { name: /Entrar em Oficina/ }));
    expect(screen.getByText(/Pode fechar: se der certo, a comunidade aparece na lista/)).toBeTruthy();
    const cancelar = screen.getByRole("button", { name: "Cancelar" });
    expect(cancelar.hasAttribute("disabled")).toBe(false);
    expect(useUiStore.getState().overlay).toBe("join-community");
    act(() => cancelar.click());
    expect(useUiStore.getState().overlay).toBeNull();
  });

  it("convite que morreu entre a prévia e o clique vai ao desfecho, não ao código cru", async () => {
    vi.spyOn(api, "inviteResolve").mockResolvedValue(PREVIA_OK);
    useSessao.setState({ entrarComunidade: vi.fn(async () => Promise.reject(recusa("E_INVITE_EXHAUSTED"))) } as never);
    abrirPorLink(CODIGO);
    fireEvent.click(await screen.findByRole("button", { name: /Entrar em Oficina/ }));
    expect(await screen.findByText("Este convite não é válido ou expirou")).toBeTruthy();
    expect(screen.queryByText(/E_INVITE_EXHAUSTED/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Entrar em Oficina/ })).toBeNull();
  });

  it("recusa que não é desfecho de convite é explicada por cima da prévia, sem o código", async () => {
    vi.spyOn(api, "inviteResolve").mockResolvedValue(PREVIA_OK);
    useSessao.setState({ entrarComunidade: vi.fn(async () => Promise.reject(recusa("E_VALIDATION"))) } as never);
    abrirPorLink(CODIGO);
    fireEvent.click(await screen.findByRole("button", { name: /Entrar em Oficina/ }));
    expect(await screen.findByText(/Seu nome não foi aceito/)).toBeTruthy();
    expect(screen.queryByText(/E_VALIDATION/)).toBeNull();
    expect(screen.getByRole("button", { name: /Entrar em Oficina/ })).toBeTruthy();
  });

  it("host inalcançável na resolução é desfecho com \"Tentar de novo\", que pergunta de novo", async () => {
    const resolve = vi
      .spyOn(api, "inviteResolve")
      .mockRejectedValueOnce(recusa("E_TIMEOUT"))
      .mockResolvedValueOnce(PREVIA_OK);
    abrirPorLink(CODIGO);
    fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Oficina")).toBeTruthy();
    expect(resolve).toHaveBeenCalledTimes(2);
  });
});

describe("prévia de convite — emenda de 2026-12-07 (§12.4, §12.6, §20.3 regra 4)", () => {
  const OFICINA_AQUI = {
    id: "c9",
    name: "Oficina",
    iconColor: "accent",
    hostPeerId: "bb".repeat(32),
    isHostedByMe: false,
    memberCount: 3,
    categoryIds: [],
    roleIds: [],
    connectionHealth: { hostStatus: "online" },
  } as Community;
  const JA_MEMBRO: InvitePreview = {
    status: "already-member",
    community: { id: "c9", name: "Oficina", iconColor: 2 },
  };

  it("orçamento cheio do host é recusa de taxa com o prazo, não erro genérico; repetir pergunta de novo", async () => {
    const resolve = vi
      .spyOn(api, "inviteResolve")
      .mockRejectedValueOnce(recusa("E_RATE_LIMITED", 10_000))
      .mockResolvedValueOnce(PREVIA_OK);
    abrirPorLink(CODIGO);
    expect(await screen.findByText(/recebendo convidados demais agora/)).toBeTruthy();
    expect(screen.getByText(/Tente de novo em 10 s/)).toBeTruthy();
    // §20.3 regra 4 — nem o banner de erro com o código cru, nem a cara de host fora do ar.
    expect(screen.queryByText(/Não foi possível conferir este convite/)).toBeNull();
    expect(screen.queryByText(/E_RATE_LIMITED/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Oficina")).toBeTruthy();
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it("a recusa de taxa no resgate diz o prazo por cima da prévia, e \"Entrar\" continua", async () => {
    vi.spyOn(api, "inviteResolve").mockResolvedValue(PREVIA_OK);
    useSessao.setState({ entrarComunidade: vi.fn(async () => Promise.reject(recusa("E_RATE_LIMITED", 4_200))) } as never);
    abrirPorLink(CODIGO);
    fireEvent.click(await screen.findByRole("button", { name: /Entrar em Oficina/ }));
    expect(await screen.findByText(/Tente de novo em 5 s/)).toBeTruthy();
    expect(screen.queryByText(/E_RATE_LIMITED/)).toBeNull();
    expect(screen.getByRole("button", { name: /Entrar em Oficina/ })).toBeTruthy();
  });

  it("\"já está nessa comunidade\" sem ela nesta máquina oferece concluir a entrada, que resgata de novo", async () => {
    vi.spyOn(api, "inviteResolve").mockResolvedValue(JA_MEMBRO);
    const entrar = vi.fn(async () => ({ communityId: "c9", defaultChannelId: "ch-1", seq: 9 }));
    useSessao.setState({ entrarComunidade: entrar } as never);
    abrirPorLink(CODIGO);
    // Contrafactual: "Ir para a comunidade" levava a uma comunidade que não abre.
    expect(screen.queryByRole("button", { name: "Ir para a comunidade" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Concluir a entrada" }));
    await waitFor(() => expect(entrar).toHaveBeenCalledWith({ codeOrLink: CODIGO }));
    await waitFor(() => expect(useUiStore.getState().overlay).toBeNull());
  });

  it("\"já está nessa comunidade\" com ela aqui continua levando até ela", async () => {
    useCommunityStore.setState({
      remote: { ...ESPELHO_VAZIO, communities: { c9: OFICINA_AQUI }, order: ["c9"], euId: "aa".repeat(32) },
    });
    vi.spyOn(api, "inviteResolve").mockResolvedValue(JA_MEMBRO);
    abrirPorLink(CODIGO);
    expect(await screen.findByRole("button", { name: "Ir para a comunidade" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Concluir a entrada" })).toBeNull();
  });

  it("um desfecho fora da união de §12.5 não derruba a tela", async () => {
    // O host de antes da emenda respondia orçamento cheio como prévia `rate-limited`.
    vi.spyOn(api, "inviteResolve").mockResolvedValue({ status: "rate-limited" } as never);
    abrirPorLink(CODIGO);
    expect(await screen.findByText(/Não foi possível conferir este convite/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });
});

/* ─── CommunityInvitesSection ─────────────────────────────────────────────── */

describe("lista de convites (§133.3, U-04)", () => {
  const comunidade = {
    id: "c1",
    name: "Oficina",
    iconColor: "accent",
    hostPeerId: "bb".repeat(32),
    isHostedByMe: true,
    memberCount: 1,
    categoryIds: [],
    roleIds: [],
    connectionHealth: { hostStatus: "online" },
  } as Community;

  function convite(extra: Partial<Invite>): Invite {
    return {
      invitePublicKey: "cc".repeat(32),
      communityId: "c1",
      createdById: "aa".repeat(32),
      createdAt: "2026-12-01T00:00:00.000Z",
      uses: 0,
      revoked: false,
      ...extra,
    } as Invite;
  }

  function semear(invites: Invite[]) {
    useCommunityStore.setState({
      remote: { ...ESPELHO_VAZIO, communities: { c1: comunidade }, order: ["c1"], invites, euId: "aa".repeat(32) },
    });
  }

  it("com o código nesta instalação: mostra o código e copia o link de §3.5", async () => {
    semear([convite({ code: "X7K2-QM9F-RT4B-N8ZP" })]);
    render(<CommunityInvitesSection community={comunidade} />);
    expect(screen.getByText("X7K2-QM9F-RT4B-N8ZP")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Copiar link do convite/ }));
    await waitFor(() => expect(copiarTexto).toHaveBeenCalledWith(`uniduni://join/${CODIGO}`));
    expect(screen.queryByText(/Só quem criou um convite/)).toBeNull();
  });

  it("convite de outra pessoa: nem código, nem chave no lugar dele, nem botão de copiar — revogar continua", () => {
    const chave = "dd".repeat(32);
    semear([convite({ invitePublicKey: chave })]);
    render(<CommunityInvitesSection community={comunidade} />);
    expect(screen.getByText("Código não disponível neste computador")).toBeTruthy();
    expect(screen.queryByText(chave)).toBeNull();
    expect(screen.queryByRole("button", { name: /Copiar link do convite/ })).toBeNull();
    expect(screen.getByText(/Só quem criou um convite vê o código dele/)).toBeTruthy();
    // Sem código, o leitor de tela ouve de qual convite é pelo resto da linha.
    expect(screen.getByRole("button", { name: "Revogar convite de Alguém, 0 usos, sem expiração" })).toBeTruthy();
  });

  it("U-05: a tela diz que não há aprovação manual e o que fazer se o link vazar", () => {
    semear([]);
    render(<CommunityInvitesSection community={comunidade} />);
    fireEvent.click(screen.getByRole("button", { name: "Criar convite" }));
    expect(screen.getByRole("dialog", { name: "Criar convite" }).textContent).toContain(
      "Quem tem o link entra direto, sem aprovação. Se ele vazar, revogue o convite.",
    );
  });

  it("os usos concordam com o número", () => {
    semear([
      convite({ invitePublicKey: "c1".repeat(32), uses: 1 }),
      convite({ invitePublicKey: "c2".repeat(32), uses: 2 }),
      convite({ invitePublicKey: "c3".repeat(32), uses: 0, maxUses: 1 }),
      convite({ invitePublicKey: "c4".repeat(32), uses: 3, maxUses: 10 }),
    ]);
    render(<CommunityInvitesSection community={comunidade} />);
    for (const usos of ["1 uso", "2 usos", "0 de 1 uso", "3 de 10 usos"]) {
      expect(document.body.textContent).toContain(` · ${usos} · `);
    }
  });

  it("a expiração diz o prazo que falta, não \"agora mesmo\"", () => {
    const daqui = (dias: number) => new Date(Date.now() + dias * 86_400_000 + 60_000).toISOString();
    semear([
      convite({ invitePublicKey: "c1".repeat(32), expiresAt: daqui(7) }),
      convite({ invitePublicKey: "c2".repeat(32) }),
      convite({ invitePublicKey: "c3".repeat(32), expiresAt: new Date(Date.now() - 60_000).toISOString() }),
    ]);
    render(<CommunityInvitesSection community={comunidade} />);
    expect(screen.getByText(/expira em 7 dias/)).toBeTruthy();
    expect(screen.getByText(/sem expiração/)).toBeTruthy();
    expect(screen.getByText(/· expirado/)).toBeTruthy();
    expect(screen.queryByText(/agora mesmo/)).toBeNull();
  });
});
