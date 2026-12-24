// @vitest-environment jsdom
/**
 * Convites: a recusa de criar e a de revogar saem em português. O aviso mostrava o código e o
 * texto do fio ("E_LIMIT_EXCEEDED — E_LIMIT_EXCEEDED"). A de criar fica no diálogo, junto do botão.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import type { Community, Invite } from "../../../domain/types";
import { api } from "../../../ipc/api";
import { IpcCommandError } from "../../../ipc/frames";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useToastStore } from "../../../store/toastStore";
import { CommunityInvitesSection } from "../CommunityInvitesSection";

const comunidade = {
  id: "c1", name: "Oficina", iconColor: "accent", hostPeerId: "bb".repeat(32), isHostedByMe: true, memberCount: 1,
  categoryIds: [], roleIds: [], connectionHealth: { hostStatus: "online" },
} as Community;
const convite = { communityId: "c1", invitePublicKey: "cc".repeat(32), code: "X7K2QM9FRT4BN8ZP", createdById: "aa".repeat(32), uses: 0 } as Invite;

const recusa = (code: string) => new IpcCommandError({ code, message: code });
const avisos = () => useToastStore.getState().toasts.map((t) => t.message);

beforeEach(() => {
  useToastStore.setState(useToastStore.getInitialState(), true);
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, communities: { c1: comunidade }, order: ["c1"], invites: [convite] },
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  ["E_LIMIT_EXCEEDED", "Esta comunidade já tem o máximo de convites ativos. Revogue um para criar outro."],
  ["E_HOST_UNAVAILABLE", "Sem conexão com quem hospeda agora."],
  ["EACCES", "Algo deu errado no Uniduni. Tente de novo; se continuar, feche e abra o aplicativo."],
])("criar recusado com %s diz o motivo, e o formulário continua aberto", async (code, frase) => {
  vi.spyOn(api, "inviteCreate").mockRejectedValue(recusa(code));
  render(<CommunityInvitesSection community={comunidade} />);
  fireEvent.click(screen.getByRole("button", { name: "Criar novo convite" }));
  const dialogo = screen.getByRole("dialog", { name: "Criar convite" });
  await act(async () => void fireEvent.click(within(dialogo).getByRole("button", { name: "Criar convite" })));
  expect(within(dialogo).getByRole("alert").textContent).toBe(frase);
  expect(screen.getByRole("dialog", { name: "Criar convite" })).toBeTruthy();
});

it("revogar recusado diz o motivo", async () => {
  vi.spyOn(api, "inviteRevoke").mockRejectedValue(recusa("E_PERMISSION_DENIED"));
  render(<CommunityInvitesSection community={comunidade} />);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: `Revogar convite ${convite.code}` })));
  expect(avisos()).toEqual(["Seu cargo não tem permissão para esta ação."]);
});

it("revogar diz ao leitor de tela qual convite saiu", async () => {
  vi.spyOn(api, "inviteRevoke").mockResolvedValue({ seq: 1 });
  vi.spyOn(api, "invites").mockResolvedValue({ items: [] });
  render(<CommunityInvitesSection community={comunidade} />);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: `Revogar convite ${convite.code}` })));
  expect(screen.queryByText(convite.code!)).toBeNull();
  expect(screen.getByRole("status").textContent).toBe(`Convite ${convite.code} revogado`);
});

it.each([
  ["offline", "A lista de convites só muda com o host conectado."],
  ["forked", "A lista de convites só muda depois da escolha da cópia que fica."],
] as const)("com o host %s, o motivo está escrito na tela, e copiar continua valendo", (hostStatus, motivo) => {
  render(<CommunityInvitesSection community={{ ...comunidade, connectionHealth: { ...comunidade.connectionHealth, hostStatus } }} />);
  expect(screen.getByText(motivo)).toBeTruthy();
  const desligado = (name: RegExp) => (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
  expect([/^Criar novo/, /^Revogar/, /^Copiar link/].map(desligado)).toEqual([true, true, false]);
});
