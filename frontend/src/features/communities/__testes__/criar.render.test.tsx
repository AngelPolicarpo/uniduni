// @vitest-environment jsdom
/**
 * Criar comunidade (§7 0.4). Com outra comunidade aberta, a nova não aparecia: só o toast. E a
 * recusa do núcleo saía como código cru, debaixo do campo Nome, que não tinha nada de errado.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { IpcCommandError } from "../../../ipc/frames";
import { useSessao } from "../../../live/sessao";
import { useCommunityStore } from "../../../store/communityStore";
import { useUiStore } from "../../../store/uiStore";
import { CreateCommunityModal } from "../CreateCommunityModal";

const inicial = {
  comunidade: useCommunityStore.getState(),
  sessao: useSessao.getState(),
  ui: useUiStore.getState(),
};
const criar = vi.fn();

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  criar.mockReset().mockResolvedValue({ communityId: "nova", defaultChannelId: "geral" });
  useSessao.setState({ ...inicial.sessao, criarComunidade: criar }, true);
  useCommunityStore.setState({ joinedCommunityIds: ["antiga", "nova"], activeCommunityId: "antiga" });
  useUiStore.setState({ overlay: "create-community" });
});
afterEach(cleanup);

const nome = () => screen.getByLabelText("Nome da comunidade");
async function preencherECriar() {
  fireEvent.change(nome(), { target: { value: "Oficina" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Criar e virar host" }));
  });
}

it("abre a comunidade nova, mesmo vindo das conversas diretas", async () => {
  useUiStore.setState({ destino: "dm" });
  render(<CreateCommunityModal />);
  await preencherECriar();
  expect(useCommunityStore.getState().activeCommunityId).toBe("nova");
  expect(useCommunityStore.getState().activeChannelByCommunity.nova).toBe("geral");
  expect(useUiStore.getState()).toMatchObject({ destino: "comunidade", overlay: null, canalParaEscrever: "geral" });
});

it("a recusa é da ação: frase junto dos botões, e o nome continua válido", async () => {
  criar.mockRejectedValue(new IpcCommandError({ code: "E_INTERNAL", message: "falhou" }));
  render(<CreateCommunityModal />);
  await preencherECriar();
  const aviso = screen.getByRole("alert");
  expect(aviso.textContent).toMatch(/^Algo deu errado no Uniduni/);
  expect(aviso.textContent).not.toContain("E_");
  expect(nome().getAttribute("aria-invalid")).toBeNull();
  expect(useUiStore.getState().overlay).toBe("create-community");
});

it("sair do nome sem ter escrito nada não acusa erro; com o resto preenchido, acusa", () => {
  render(<CreateCommunityModal />);
  fireEvent.blur(nome());
  expect(screen.queryByRole("alert")).toBeNull();
  const descricao = screen.getByLabelText("Descrição (opcional)");
  fireEvent.change(descricao, { target: { value: "Marcenaria" } });
  fireEvent.blur(descricao);
  expect(screen.getByRole("alert").textContent).toBe("Digite um nome para a comunidade.");
});

it("nunca nasce cinza, que no rail é a cor da comunidade encerrada", () => {
  for (const sorteio of [0, 0.25, 0.5, 0.75, 0.999]) {
    vi.spyOn(Math, "random").mockReturnValue(sorteio);
    render(<CreateCommunityModal />);
    expect(screen.getByRole("button", { name: "Cinza" }).getAttribute("aria-pressed")).toBe("false");
    cleanup();
  }
  vi.restoreAllMocks();
});
