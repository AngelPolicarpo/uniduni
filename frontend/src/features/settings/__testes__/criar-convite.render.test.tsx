// @vitest-environment jsdom
/**
 * "Criar convite" (§10, 3.1b): é a única porta de entrada da comunidade, e o código do convite
 * novo só aparecia num aviso de 4 s, sem botão de copiar. Pelo rail era pior: o formulário abria
 * atrás da janela de Configurações.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import type { Community, Role } from "../../../domain/types";
import { api } from "../../../ipc/api";
import type { InviteItem } from "../../../ipc/dto";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useUiStore } from "../../../store/uiStore";
import { CommunitySettings } from "../CommunitySettings";
import { validadeDoConvite } from "../textosDoConvite";

const EU = "aa".repeat(32);
const DIA = 24 * 60 * 60 * 1000;
const LINK = "uniduni://join/X7K2QM9FRT4BN8ZP";
const fundadora = { id: "f", name: "Fundadora", position: 1, color: "role-blue", isFounder: true, permissions: ["create_invite", "manage_roles"], mentionable: false, memberCount: 1 } as unknown as Role;
const comunidade = {
  id: "c1", name: "Oficina", description: "", iconColor: "accent", isFounder: true, memberCount: 1,
  categoryIds: [], roleIds: ["f"], connection: { status: "connected", peers: 2 },
} as unknown as Community;
const convite = (chave: string, code: string, createdAt: number) =>
  ({ invitePublicKey: chave.repeat(32), codeAvailable: true, code, createdBy: { key: EU }, createdAt, uses: 0 }) as InviteItem;
const ANTIGO = convite("a1", "ANT1-ANT1-ANT1-ANT1", 1);
const NOVO = convite("b2", "X7K2-QM9F-RT4B-N8ZP", 2);

const copiar = vi.fn<(texto: string) => Promise<void>>();
const clicar = async (alvo: HTMLElement) => {
  await act(async () => void fireEvent.click(alvo));
};
const botao = (name: string) => screen.getAllByRole("button", { name }).at(-1)!;
const campo = () => screen.getByRole("textbox", { name: "Link do convite" }) as HTMLInputElement;
const status = () => within(screen.getByRole("dialog", { name: "Convite criado" })).getByRole("status").textContent;

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState() };
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { c1: comunidade }, order: ["c1"], roles: { f: fundadora }, euId: EU,
      membersByCommunity: { c1: [{ identityId: EU, communityId: "c1", displayName: "Ana", handle: "@ana", avatarColor: "accent", roleIds: ["f"], joinedAt: "", presence: "online", banned: false }] },
    },
  } as never);
  copiar.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copiar } });
  vi.spyOn(api, "inviteCreate").mockImplementation(async () => ({
    invitePublicKey: NOVO.invitePublicKey, code: NOVO.code!, expiresAt: Date.now() + 7 * DIA, maxUses: 10, seq: 1,
  }));
  // §15.6: na ordem do log, o mais novo vem por último.
  vi.spyOn(api, "invites").mockResolvedValue({ items: [ANTIGO, NOVO] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function criar() {
  await clicar(botao("Criar convite"));
  fireEvent.change(screen.getByRole("combobox", { name: "Expiração" }), { target: { value: "7" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Limite de usos" }), { target: { value: "10" } });
  await clicar(botao("Criar convite"));
}

describe("o convite criado", () => {
  beforeEach(() => void render(<CommunitySettings community={comunidade} onClose={() => {}} />));

  it("orienta sobre links reutilizáveis e envia o limite de um uso quando escolhido", async () => {
    await clicar(botao("Criar convite"));
    const limite = screen.getByRole("combobox", { name: "Limite de usos" });
    const dica = () => document.getElementById(limite.getAttribute("aria-describedby")!)?.textContent;
    expect(dica()).toContain("Contas falsas");
    fireEvent.change(limite, { target: { value: "10" } });
    expect(dica()).toContain("escolha “1 uso”");
    fireEvent.change(limite, { target: { value: "1" } });
    expect(dica()).toContain("A primeira pessoa a entrar");
    await clicar(botao("Criar convite"));
    expect(api.inviteCreate).toHaveBeenCalledWith({ communityId: "c1", maxUses: 1 });
  });

  it("mostra o link inteiro no próprio diálogo, com validade e usos, e o foco em \"Copiar link\"", async () => {
    await criar();
    expect(api.inviteCreate).toHaveBeenCalledWith({ communityId: "c1", expiresInDays: 7, maxUses: 10 });
    expect(campo().value).toBe(LINK);
    expect(campo().readOnly).toBe(true);
    expect(document.getElementById(campo().getAttribute("aria-describedby")!)!.textContent).toBe("Expira em 7 dias ou depois de 10 usos.");
    expect(document.activeElement).toBe(botao("Copiar link"));
    expect(status()).toBe("Convite criado");
  });

  it("\"Copiar link\" copia, e quem responde é o próprio botão", async () => {
    await criar();
    await clicar(botao("Copiar link"));
    expect(copiar).toHaveBeenCalledWith(LINK);
    expect(document.activeElement).toBe(botao("Link copiado"));
    expect(status()).toBe("Link copiado");
  });

  it("sem a área de transferência, diz que não copiou e deixa o link selecionado", async () => {
    copiar.mockRejectedValue(new Error("NotAllowedError"));
    await criar();
    await clicar(botao("Copiar link"));
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível copiar o link");
    expect(document.activeElement).toBe(campo());
    expect(campo().value.slice(campo().selectionStart!, campo().selectionEnd!)).toBe(LINK);
  });

  it("dois cliques no mesmo quadro criam um convite só", async () => {
    await clicar(botao("Criar convite"));
    await act(async () => {
      fireEvent.click(botao("Criar convite"));
      fireEvent.click(botao("Criar convite"));
    });
    expect(api.inviteCreate).toHaveBeenCalledTimes(1);
  });
});

it("\"Convidar pessoas\" abre o formulário por cima das Configurações, e só uma vez", async () => {
  const abertos: (string | null)[] = [];
  const original = HTMLDialogElement.prototype.showModal;
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) {
    abertos.push(this.getAttribute("aria-label"));
    original.call(this);
  });
  useUiStore.getState().openCommunitySettings("convite");
  render(<CommunitySettings community={comunidade} onClose={() => {}} />);
  // O último a abrir fica por cima, e deixa os outros inertes.
  expect(abertos).toEqual(["Oficina", "Criar convite"]);

  await clicar(botao("Criar convite"));
  await clicar(botao("Concluir"));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Convite criado" })).toBeNull());
  // O foco volta para junto da lista, e o convite novo é o primeiro dela.
  expect(document.activeElement).toBe(botao("Criar convite"));
  expect(screen.getAllByText(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/).map((e) => e.textContent)).toEqual([NOVO.code, ANTIGO.code]);

  await clicar(screen.getByRole("tab", { name: "Cargos" }));
  await clicar(screen.getByRole("tab", { name: "Geral" }));
  expect(screen.queryByRole("dialog", { name: "Criar convite" })).toBeNull();
});

it.each([
  [{}, "Não expira nem tem limite de usos."],
  [{ maxUses: 1 }, "Não expira, e vale para 1 uso."],
  [{ expiresAt: Date.now() + DIA + 60_000 }, "Expira em 1 dia, sem limite de usos."],
  [{ expiresAt: Date.now() + 30 * DIA + 60_000, maxUses: 100 }, "Expira em 30 dias ou depois de 100 usos."],
])("até quando vale: %o", (resposta, frase) => {
  expect(validadeDoConvite(resposta)).toBe(frase);
});
