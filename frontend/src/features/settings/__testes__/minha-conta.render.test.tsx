// @vitest-environment jsdom
/**
 * 3.1 → Minha conta (emenda de 2026-12-22): a identidade primeiro, o que se sabe do backup, o
 * que fica legível no disco (U-28, L-2) e a recusa da remoção dita onde a pessoa está.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";

vi.mock("../../../ipc/api", () => ({
  api: {
    identityWipe: vi.fn(),
    identityExport: vi.fn(),
    dmPrefs: vi.fn(() => Promise.resolve({ contactPolicy: "anyone" })),
  },
  cliente: { subscribe: vi.fn() },
}));

import { api } from "../../../ipc/api";
import type { PonteDeContas } from "../../../ipc/bridge";
import type { CoreStatus } from "../../../ipc/dto";
import { IpcCommandError } from "../../../ipc/frames";
import type { Community, Identity } from "../../../domain/types";
import { useSessao } from "../../../live/sessao";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { useUiStore } from "../../../store/uiStore";
import { useContasDoComputador } from "../../contas/contasDoComputador";
import { AccountIdentityTab } from "../AccountIdentityTab";
import { AccountSettings } from "../AccountSettings";
import { TEXTO_EM_CLARO_NO_DISCO, TITULO_SEM_COFRE } from "../chaveDeIdentidade";

const EU: Identity = {
  id: "a".repeat(64),
  displayName: "Ana Clara",
  handle: "@k3f9-2mqa",
  avatarColor: "role-blue",
  publicKey: "a".repeat(64),
  presence: "online",
  createdAt: new Date(0).toISOString(),
};

function comunidades(...lista: Array<Partial<Community> & { id: string }>) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: Object.fromEntries(
        lista.map((c) => [
          c.id,
          {
            name: c.id,
            iconColor: "accent",
            hostPeerId: "outra",
            isHostedByMe: false,
            memberCount: 3,
            categoryIds: [],
            roleIds: [],
            connectionHealth: { hostStatus: "online" },
            ...c,
          } as Community,
        ]),
      ),
      order: lista.map((c) => c.id),
      euId: "eu",
    },
    joinedCommunityIds: lista.map((c) => c.id),
  });
}

function comPonte() {
  const contas = [
    {
      id: "padrao",
      resumo: { publicKey: EU.publicKey, handle: EU.handle, displayName: "Ana Clara", avatarColor: 3 },
      ultimoUsoEm: 2,
      ativa: true,
    },
    {
      id: "0123456789abcdef",
      resumo: { publicKey: "b".repeat(64), handle: "@bbbb-cccc", displayName: "Bia", avatarColor: 5 },
      ultimoUsoEm: 1,
      ativa: false,
    },
  ];
  (window as unknown as { electron?: unknown }).electron = {
    contaAtiva: "padrao",
    contas: { listar: vi.fn<PonteDeContas["listar"]>(async () => ({ ativa: "padrao", contas })) },
    getEpoch: () => 1,
    on: vi.fn(),
    off: vi.fn(),
  };
}

const sessaoInicial = useSessao.getState();
beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.identityWipe).mockReset();
  useContasDoComputador.setState({ lista: null });
  useSettingsStore.setState({ ultimoBackup: null });
  useSessao.setState(sessaoInicial, true);
  useIdentityStore.setState({ identity: EU });
  comunidades({ id: "c1" });
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { electron?: unknown }).electron;
});

describe("a ordem da aba", () => {
  it("a identidade vem primeiro, o backup logo depois, e as contas descem", async () => {
    comPonte();
    render(<AccountIdentityTab identity={EU} />);
    await screen.findByText("Adicionar conta");
    expect(screen.getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual([
      "Identidade",
      "Backup da identidade",
      "Conversas diretas",
      "Contas neste computador",
      "Privacidade",
      "Zona de perigo",
    ]);
  });

  it("\"Trocar de conta\" abre na lista de contas, com o foco na troca", async () => {
    comPonte();
    const rolou = vi.fn();
    Element.prototype.scrollIntoView = rolou;
    useUiStore.getState().openAccountSettings("contas");
    render(<AccountSettings onClose={() => {}} />);
    const trocar = await screen.findByRole("button", { name: "Trocar para Bia" });
    await waitFor(() => expect(document.activeElement).toBe(trocar));
    expect(rolou.mock.contexts[0]).toBe(trocar.closest("section"));
    // Voltar a Minha conta depois começa pelo topo.
    rolou.mockClear();
    fireEvent.click(screen.getByRole("tab", { name: "Aparência" }));
    fireEvent.click(screen.getByRole("tab", { name: "Minha conta" }));
    await screen.findByRole("button", { name: "Trocar para Bia" });
    await new Promise((r) => requestAnimationFrame(r));
    expect(rolou).not.toHaveBeenCalled();
  });
});

describe("U-01 — o que se sabe do backup", () => {
  it("sem registro convida a fazer, e não afirma que nunca houve um", () => {
    render(<AccountIdentityTab identity={EU} />);
    expect(screen.getByText("Faça um backup desta identidade")).toBeTruthy();
    expect(screen.queryByText(/ainda não fez/)).toBeNull();
  });

  it("com registro diz a data e quantas comunidades ficaram de fora", () => {
    const em = new Date(2026, 2, 12, 9).getTime();
    useSettingsStore.setState({ ultimoBackup: { em, comunidades: ["c1"] } });
    const { rerender } = render(<AccountIdentityTab identity={EU} />);
    expect(screen.getByText("Último backup em 12 mar 2026")).toBeTruthy();
    expect(screen.getByText(/leva todas as suas comunidades/)).toBeTruthy();

    comunidades({ id: "c1" }, { id: "c2" });
    rerender(<AccountIdentityTab identity={EU} />);
    expect(screen.getByText("1 comunidade ainda não está nele. Faça outro para incluí-la.")).toBeTruthy();

    // A encerrada e a que perdi não têm o que recuperar: não cobram backup.
    comunidades({ id: "c1" }, { id: "c2" }, { id: "c3" }, { id: "c4", endedAt: 1 }, { id: "c5", removedReason: "left" });
    rerender(<AccountIdentityTab identity={EU} />);
    expect(screen.getByText("2 comunidades ainda não estão nele. Faça outro para incluí-las.")).toBeTruthy();
  });

  it("salvar registra as comunidades do momento do pedido, mesmo que outra chegue antes de o arquivo sair", async () => {
    let salvar = () => {};
    vi.mocked(api.identityExport).mockReturnValue(new Promise((r) => (salvar = () => r({} as never))));
    render(<AccountIdentityTab identity={EU} />);
    fireEvent.click(screen.getByRole("button", { name: "Fazer backup" }));
    for (const campo of ["Frase secreta", "Repita a frase secreta"]) {
      fireEvent.change(screen.getByLabelText(campo), { target: { value: "frase longa o bastante" } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Salvar backup" }));
    comunidades({ id: "c1" }, { id: "c2" });
    salvar();
    expect(await screen.findByText(/1 comunidade ainda não está nele/)).toBeTruthy();
    expect(useSettingsStore.getState().ultimoBackup?.comunidades).toEqual(["c1"]);
  });
});

describe("U-28 e L-2 — o que fica legível neste computador", () => {
  it("com o cofre do sistema, o texto obrigatório inteiro", () => {
    useSessao.setState({ status: { keystore: "secure" } as CoreStatus });
    render(<AccountIdentityTab identity={EU} />);
    expect(screen.getByText(TEXTO_EM_CLARO_NO_DISCO)).toBeTruthy();
    expect(screen.queryByText(TITULO_SEM_COFRE)).toBeNull();
  });

  it("sem o cofre, o aviso permanente no lugar da promessa que seria falsa", () => {
    useSessao.setState({ status: { keystore: "insecure-fallback" } as CoreStatus });
    render(<AccountIdentityTab identity={EU} />);
    expect(screen.getByText(TITULO_SEM_COFRE)).toBeTruthy();
    expect(screen.queryByText(/fica protegida pelo cofre/)).toBeNull();
  });

  it("o indicador da barra de título abre a aba já nesta seção, com o foco no aviso", async () => {
    const rolou = vi.fn();
    Element.prototype.scrollIntoView = rolou;
    useSessao.setState({ status: { keystore: "insecure-fallback" } as CoreStatus });
    useUiStore.getState().openAccountSettings("privacidade");
    render(<AccountSettings onClose={() => {}} />);
    const secao = screen.getByRole("heading", { name: "Privacidade" }).closest("section");
    await waitFor(() => expect(document.activeElement?.closest("section")).toBe(secao));
    expect(rolou.mock.contexts).toEqual([secao]);
  });
});

describe("remover a conta", () => {
  function abrir() {
    render(<AccountIdentityTab identity={EU} />);
    fireEvent.click(screen.getByRole("button", { name: "Remover esta conta deste computador" }));
    fireEvent.click(screen.getByRole("button", { name: "Remover conta" }));
  }

  it("a recusa aparece no diálogo, que continua aberto", async () => {
    vi.mocked(api.identityWipe).mockRejectedValue(new IpcCommandError({ code: "E_STORAGE_FULL", message: "" }));
    abrir();
    expect((await screen.findByText(/espaço em disco/)).getAttribute("role")).toBe("alert");
    expect(screen.getByRole("button", { name: "Remover conta" })).toBeTruthy();
  });

  it("desistir na caixa do sistema fecha sem aviso", async () => {
    vi.mocked(api.identityWipe).mockRejectedValue(new IpcCommandError({ code: "E_CANCELLED", message: "" }));
    abrir();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remover conta" })).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("comunidade hospedada que já foi encerrada não entra na conta do que se perde", () => {
    comunidades({ id: "c1", isHostedByMe: true, endedAt: 1 });
    render(<AccountIdentityTab identity={EU} />);
    fireEvent.click(screen.getByRole("button", { name: "Remover esta conta deste computador" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
