// @vitest-environment jsdom
/**
 * U-35 (emenda de 2026-12-08; `backend-v2.md` §3.6) — as telas de várias contas.
 *
 * O que se afirma: sem a ponte de contas nada de U-35 aparece; com ela, a lista mostra cada
 * conta com o texto da L-30 e o do endereço comum; trocar sem impacto vai direto ao main, e
 * trocar com gente conectada passa pelo modal de U-06 com o verbo da troca; adicionar grava a
 * herança do STUN de terceiro; "Voltar para <conta>" só aparece numa conta vazia e a
 * descarta; a remoção nomeia o que deixa de existir e oferece o backup antes.
 *
 * Verificado por mutação: com `pedir` chamando `executar` sem medir, "trocar com gente
 * conectada passa pelo modal" reprova; com `VoltarParaOutraConta` sem a condição
 * `aberta.resumo !== null`, "numa conta com identidade não há porta de volta" reprova.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";

vi.mock("../../../ipc/api", () => ({
  api: {
    identityWipe: vi.fn(),
    identityExport: vi.fn(),
    // Minha conta tem a política de contato (fatia 7), que lê a preferência ao montar.
    dmPrefs: vi.fn(() => Promise.resolve({ contactPolicy: "anyone" })),
  },
  cliente: { subscribe: vi.fn() },
}));

import { api } from "../../../ipc/api";
import type { Community, Identity } from "../../../domain/types";
import type { ContaNoComputador, PonteDeContas } from "../../../ipc/bridge";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useImpactoDoNucleo } from "../../host/hostExit";
import { useSettingsStore } from "../../../store/settingsStore";
import { useToastStore } from "../../../store/toastStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { lerHerancaDaContaNova } from "../../../store/persistenciaPorConta";
import { ContasNesteComputador } from "../ContasNesteComputador";
import { IpcCommandError } from "../../../ipc/frames";
import { useSessao } from "../../../live/sessao";
import { OnboardingScreen } from "../../onboarding/OnboardingScreen";
import { VoltarParaOutraConta } from "../VoltarParaOutraConta";
import { TEXTO_MESMO_ENDERECO, TEXTO_UMA_CONTA_ABERTA, useContasDoComputador } from "../contasDoComputador";
import { AccountIdentityTab } from "../../settings/AccountIdentityTab";

const ANA: ContaNoComputador = {
  id: "padrao",
  resumo: { publicKey: "a".repeat(64), handle: "@k3f9-2mqa", displayName: "Ana", avatarColor: 3 },
  ultimoUsoEm: 2,
  ativa: true,
};
const BIA: ContaNoComputador = {
  id: "0123456789abcdef",
  resumo: { publicKey: "b".repeat(64), handle: "@bbbb-cccc", displayName: "Bia", avatarColor: 5 },
  ultimoUsoEm: 1,
  ativa: false,
};

function ponte(contas: ContaNoComputador[]) {
  const p = {
    listar: vi.fn<PonteDeContas["listar"]>(async () => ({ ativa: contas.find((c) => c.ativa)!.id, contas })),
    trocar: vi.fn<PonteDeContas["trocar"]>(async () => ({ ok: true })),
    adicionar: vi.fn<PonteDeContas["adicionar"]>(async () => ({ ok: true, id: "ffffffffffffffff" })),
    descartarNova: vi.fn<PonteDeContas["descartarNova"]>(async () => ({ ok: true })),
  };
  (window as unknown as { electron?: unknown }).electron = {
    contaAtiva: contas.find((c) => c.ativa)!.id,
    contas: p,
    getEpoch: () => 1,
    on: vi.fn(),
    off: vi.fn(),
  };
  return p;
}

const comunidade = {
  id: "c1",
  name: "Oficina",
  iconColor: "accent",
  hostPeerId: "eu",
  isHostedByMe: true,
  memberCount: 3,
  categoryIds: [],
  roleIds: [],
  connectionHealth: { hostStatus: "online" },
} as Community;

function nucleoResponde(online: number) {
  useImpactoDoNucleo.setState({
    ler: vi.fn(async () => new Map([["c1", { communityId: "c1", onlineCount: online, inCallCount: 0, pendingReplication: 0 }]])),
  } as never);
}

const inicial = {
  comunidade: useCommunityStore.getState(),
  impacto: useImpactoDoNucleo.getState(),
  voz: useVoiceStore.getState(),
};

beforeEach(() => {
  localStorage.clear();
  useContasDoComputador.setState({ lista: null });
  useCommunityStore.setState(inicial.comunidade, true);
  useImpactoDoNucleo.setState(inicial.impacto, true);
  useVoiceStore.setState(inicial.voz, true);
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, communities: { c1: comunidade }, order: ["c1"], euId: "eu" },
    joinedCommunityIds: ["c1"],
  });
  useToastStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { electron?: unknown }).electron;
});

describe("Contas neste computador", () => {
  it("sem a ponte de contas, nada aparece", async () => {
    const { container } = render(<ContasNesteComputador />);
    await act(async () => {});
    expect(container.textContent).toBe("");
  });

  it("lista as contas, marca a aberta e diz os dois textos obrigatórios", async () => {
    ponte([ANA, BIA]);
    render(<ContasNesteComputador />);
    expect(await screen.findByText("Bia")).toBeTruthy();
    expect(screen.getByText("@k3f9-2mqa")).toBeTruthy();
    expect(screen.getByText("Aberta")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Trocar para Bia" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Trocar para Ana" })).toBeNull();
    expect(screen.getByText(TEXTO_UMA_CONTA_ABERTA)).toBeTruthy();
    expect(screen.getByText(TEXTO_MESMO_ENDERECO)).toBeTruthy();
  });

  it("trocar sem ninguém afetado vai direto ao main", async () => {
    const p = ponte([ANA, BIA]);
    nucleoResponde(0);
    render(<ContasNesteComputador />);
    fireEvent.click(await screen.findByRole("button", { name: "Trocar para Bia" }));
    await waitFor(() => expect(p.trocar).toHaveBeenCalledWith(BIA.id));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("trocar numa chamada de comunidade alheia pergunta antes (emenda de 2026-12-11)", async () => {
    const p = ponte([ANA, BIA]);
    nucleoResponde(0);
    useCommunityStore.setState({
      remote: {
        ...useCommunityStore.getState().remote,
        channels: { v1: { id: "v1", communityId: "c1", categoryId: "x", type: "voice", name: "sala", unreadCount: 0, pendingMentions: 0, muted: false } as never },
      },
    });
    useVoiceStore.setState({ channelId: "v1", communityId: "c1" });
    render(<ContasNesteComputador />);
    fireEvent.click(await screen.findByRole("button", { name: "Trocar para Bia" }));
    const modal = await screen.findByRole("dialog", { name: "Trocar de conta sai da chamada" });
    expect(modal.textContent).toContain("na chamada de sala");
    expect(p.trocar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sair e trocar" }));
    await waitFor(() => expect(p.trocar).toHaveBeenCalledWith(BIA.id));
  });

  it("trocar com gente conectada passa pelo modal de U-06, com o verbo da troca", async () => {
    const p = ponte([ANA, BIA]);
    nucleoResponde(2);
    render(<ContasNesteComputador />);
    fireEvent.click(await screen.findByRole("button", { name: "Trocar para Bia" }));
    expect(await screen.findByText("Trocar de conta desconecta 2 pessoas")).toBeTruthy();
    expect(p.trocar).not.toHaveBeenCalled();
    // O título entra no DOM antes do `showModal()` (efeito do Modal); o botão só é acessível
    // com o diálogo aberto, e sob carga o `getByRole` chegava antes dele.
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(p.trocar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Trocar para Bia" }));
    fireEvent.click(await screen.findByRole("button", { name: "Trocar mesmo assim" }));
    await waitFor(() => expect(p.trocar).toHaveBeenCalledWith(BIA.id));
  });

  it("adicionar grava a herança do STUN de terceiro desta conta", async () => {
    const p = ponte([ANA, BIA]);
    nucleoResponde(0);
    useSettingsStore.setState({ stunDeTerceiro: { enabled: false, servers: [], source: "user" } });
    render(<ContasNesteComputador />);
    fireEvent.click(await screen.findByRole("button", { name: /Adicionar conta/ }));
    await waitFor(() => expect(p.adicionar).toHaveBeenCalled());
    expect(lerHerancaDaContaNova()).toEqual({ stunDeTerceiro: false });
  });

  it("a recusa do main vira aviso, e a herança não fica para trás", async () => {
    const p = ponte([ANA, BIA]);
    nucleoResponde(0);
    p.adicionar.mockResolvedValue({ ok: false, code: "E_VALIDATION" });
    render(<ContasNesteComputador />);
    fireEvent.click(await screen.findByRole("button", { name: /Adicionar conta/ }));
    await waitFor(() => expect(useToastStore.getState().toasts.map((t) => t.message)).toContain(
      "Termine de criar a conta nova, ou volte dela, antes de adicionar outra.",
    ));
    expect(lerHerancaDaContaNova()).toBeNull();
  });
});

describe("Voltar para <conta> na 0.1", () => {
  const VAZIA: ContaNoComputador = { id: "ffffffffffffffff", resumo: null, ultimoUsoEm: 3, ativa: true };

  it("numa conta vazia, oferece a de uso mais recente e a descarta ao voltar", async () => {
    const p = ponte([{ ...ANA, ativa: false }, BIA, VAZIA]);
    render(<VoltarParaOutraConta />);
    fireEvent.click(await screen.findByRole("button", { name: "Voltar para Ana" }));
    await waitFor(() => expect(p.descartarNova).toHaveBeenCalledWith("padrao"));
  });

  it("com o aceite do cofre em voo não dá para voltar: a conta sumiria no meio da criação", async () => {
    ponte([{ ...ANA, ativa: false }, BIA, VAZIA]);
    let aceitar = () => {};
    const criarIdentidade = vi.fn(async () => {});
    criarIdentidade.mockRejectedValueOnce(new IpcCommandError({ code: "E_KEYSTORE_INSECURE", message: "" }));
    useSessao.setState({ criarIdentidade, aceitarCofreInseguro: () => new Promise<void>((ok) => (aceitar = ok)) } as never);
    render(<OnboardingScreen />);
    const voltar = () => screen.getByRole<HTMLButtonElement>("button", { name: "Voltar para Ana" });
    await screen.findByRole("button", { name: "Voltar para Ana" });
    fireEvent.change(screen.getByLabelText("Nome de exibição"), { target: { value: "Lia" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar identidade" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    expect(voltar().disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Aceitar e continuar" }));
    expect(voltar().disabled).toBe(true);
    await act(async () => aceitar());
    expect(criarIdentidade).toHaveBeenCalledTimes(2);
    // Criada: a rota troca em seguida, e voltar descartaria a identidade que acabou de nascer.
    expect(voltar().disabled).toBe(true);
  });

  it("numa conta com identidade não há porta de volta", async () => {
    ponte([ANA, BIA]);
    const { container } = render(<VoltarParaOutraConta />);
    await act(async () => {});
    expect(container.textContent).toBe("");
  });
});

describe("Remover esta conta deste computador", () => {
  const identidade = {
    id: "eu",
    publicKey: "a".repeat(64),
    displayName: "Ana",
    avatarColor: "accent",
    presence: "online",
  } as unknown as Identity;

  it("nomeia o que deixa de existir para todos e oferece o backup antes", async () => {
    ponte([ANA, BIA]);
    render(<AccountIdentityTab identity={identidade} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remover esta conta deste computador" }));
    expect(screen.getByText("Remover esta conta deste computador?")).toBeTruthy();
    expect(
      screen.getByText(
        "A comunidade que esta conta hospeda deixa de existir para todos, a não ser que alguém assuma por sucessão ou que você restaure um backup.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fazer backup antes" }));
    expect(await screen.findByRole("button", { name: "Salvar backup" })).toBeTruthy();
  });

  it("remover chama o wipe e esquece o que o renderer guardava da conta", async () => {
    ponte([ANA, BIA]);
    vi.mocked(api.identityWipe).mockResolvedValue({} as never);
    localStorage.setItem("comunidade-p2p:settings@padrao", "{}");
    localStorage.setItem("comunidade-p2p:settings@0123456789abcdef", "{}");
    render(<AccountIdentityTab identity={identidade} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remover esta conta deste computador" }));
    fireEvent.click(screen.getByRole("button", { name: "Remover conta" }));
    await waitFor(() => expect(api.identityWipe).toHaveBeenCalled());
    await waitFor(() => expect(localStorage.getItem("comunidade-p2p:settings@padrao")).toBeNull());
    expect(localStorage.getItem("comunidade-p2p:settings@0123456789abcdef")).toBe("{}");
  });
});
