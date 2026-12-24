// @vitest-environment jsdom
/**
 * Foto de perfil e cor livre do avatar (emenda de 2026-12-08, §6.4.2).
 *
 * O que se prende: o `<Avatar>` desenha a foto quando os bytes chegam e as iniciais até lá;
 * a cor livre pinta o fundo; a aba de identidade manda a curada na hora, a personalizada só
 * no botão, e a foto sai e é removida pela mesma porta de `identity.update`.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";

vi.mock("../../../ipc/api", () => ({
  api: {
    avatarImage: vi.fn(),
    identityWipe: vi.fn(),
    identityExport: vi.fn(),
    // Minha conta tem a política de contato (fatia 7), que lê a preferência ao montar.
    dmPrefs: vi.fn(() => Promise.resolve({ contactPolicy: "anyone" })),
  },
  cliente: { subscribe: vi.fn() },
}));

import { api } from "../../../ipc/api";
import type { Identity } from "../../../domain/types";
import { Avatar } from "../../../components/ui/Avatar";
import { limparCacheDeAvatares } from "../../../store/avatarStore";
import { useIdentityStore } from "../../../store/identityStore";
import { AccountIdentityTab } from "../AccountIdentityTab";

const ID_DA_FOTO = "f".repeat(64);

const EU: Identity = {
  id: "a".repeat(64),
  displayName: "Ana Clara",
  handle: "k3f9-2mqa",
  avatarColor: "role-blue",
  publicKey: "a".repeat(64),
  presence: "online",
  createdAt: new Date(0).toISOString(),
};

function porta() {
  const canal = { atualizar: vi.fn(async () => ({})), definirPresenca: vi.fn(async () => ({})) };
  useIdentityStore.getState().configurarEscrita(canal);
  return canal;
}

afterEach(cleanup);
beforeEach(() => {
  limparCacheDeAvatares();
  vi.mocked(api.avatarImage).mockReset();
  useIdentityStore.setState({ identity: EU });
});

describe("<Avatar> com foto e cor livre", () => {
  it("iniciais até os bytes chegarem; depois a foto, pedida uma vez só", async () => {
    vi.mocked(api.avatarImage).mockResolvedValue({ base64: "UklGRgAAAABXRUJQ" });
    const { container } = render(
      <>
        <Avatar name="Ana Clara" color="role-blue" imageId={ID_DA_FOTO} />
        <Avatar name="Ana Clara" color="role-blue" imageId={ID_DA_FOTO} />
      </>,
    );
    expect(container.querySelectorAll('[data-iniciais="AC"]')).toHaveLength(2);
    await waitFor(() => expect(container.querySelectorAll("img").length).toBe(2));
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/webp;base64,UklGRgAAAABXRUJQ");
    expect(api.avatarImage).toHaveBeenCalledTimes(1);
  });

  it("foto que não vem: ficam as iniciais, sem erro", async () => {
    vi.mocked(api.avatarImage).mockRejectedValue(new Error("E_NOT_FOUND"));
    const { container } = render(<Avatar name="Bia" color="role-gold" imageId={ID_DA_FOTO} />);
    await waitFor(() => expect(api.avatarImage).toHaveBeenCalled());
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-iniciais]")?.getAttribute("data-iniciais")).toBe("BI");
  });

  it("a cor livre pinta o fundo no lugar do token, com tinta legível", () => {
    const { container } = render(<Avatar name="Ana" color="role-blue" rgb="#ffee00" />);
    const disco = container.querySelector("[aria-hidden='true']") as HTMLElement;
    expect(disco.style.backgroundColor).toBe("rgb(255, 238, 0)");
    expect(disco.className).not.toContain("bg-role-blue");
    // Amarelo claro pede tinta escura.
    expect(disco.style.color).toBe("rgb(14, 15, 20)");
  });
});

describe("aba de identidade", () => {
  it("a curada sai no clique; a personalizada só em \"Usar esta cor\"", () => {
    const canal = porta();
    render(<AccountIdentityTab identity={EU} />);
    fireEvent.click(screen.getByRole("button", { name: "Verde" }));
    expect(canal.atualizar).toHaveBeenLastCalledWith({ avatarColor: "role-green" });

    fireEvent.click(screen.getByRole("button", { name: "Cor personalizada" }));
    fireEvent.change(screen.getByLabelText("Hex"), { target: { value: "#12ab34" } });
    expect(canal.atualizar).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Usar esta cor" }));
    expect(canal.atualizar).toHaveBeenLastCalledWith({ avatarRgb: "#12ab34" });
  });

  it("sem foto oferece escolher; com foto, trocar e remover — remover pede confirmação", () => {
    const canal = porta();
    const { rerender } = render(<AccountIdentityTab identity={EU} />);
    expect(screen.queryByRole("button", { name: "Remover foto" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Escolher foto" }));
    expect(screen.getByRole("button", { name: "Escolher imagem" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    rerender(<AccountIdentityTab identity={{ ...EU, avatarImageId: ID_DA_FOTO }} />);
    expect(screen.getByRole("button", { name: "Trocar foto" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remover foto" }));
    // Emenda de 2026-12-11: o clique abre a confirmação; só o botão dela remove.
    expect(canal.atualizar).not.toHaveBeenCalledWith({ avatarImage: null });
    const modal = screen.getByRole("dialog", { name: "Remover a foto de perfil?" });
    fireEvent.click(within(modal).getByRole("button", { name: "Remover foto" }));
    expect(canal.atualizar).toHaveBeenLastCalledWith({ avatarImage: null });
  });
});

describe("nome de exibição (§10, 3.1) — rascunho, gravado ao sair do campo", () => {
  function campo() {
    return screen.getByLabelText("Nome de exibição") as HTMLInputElement;
  }

  it("digitar não grava, e o espaço digitado fica; sair do campo grava uma vez", () => {
    const canal = porta();
    render(<AccountIdentityTab identity={EU} />);
    fireEvent.change(campo(), { target: { value: "Ana Clara " } });
    fireEvent.change(campo(), { target: { value: "Ana Clara X" } });
    // Antes, cada tecla era um `identity.update` e o `trim` comia o espaço: "Ana ClaraX".
    expect(canal.atualizar).not.toHaveBeenCalled();
    expect(campo().value).toBe("Ana Clara X");
    fireEvent.blur(campo());
    expect(canal.atualizar).toHaveBeenCalledTimes(1);
    expect(canal.atualizar).toHaveBeenCalledWith({ displayName: "Ana Clara X" });
  });

  it("Enter grava; o mesmo nome não grava de novo", () => {
    const canal = porta();
    render(<AccountIdentityTab identity={EU} />);
    fireEvent.change(campo(), { target: { value: "Ana Clara  " } });
    fireEvent.keyDown(campo(), { key: "Enter" });
    expect(canal.atualizar).not.toHaveBeenCalled();
    fireEvent.change(campo(), { target: { value: "Ana" } });
    fireEvent.keyDown(campo(), { key: "Enter" });
    expect(canal.atualizar).toHaveBeenCalledWith({ displayName: "Ana" });
  });

  it("fechar com o nome digitado grava: o Esc tira o campo da tela sem blur", () => {
    const canal = porta();
    const { unmount } = render(<AccountIdentityTab identity={EU} />);
    fireEvent.change(campo(), { target: { value: "Ana Torres" } });
    unmount();
    expect(canal.atualizar).toHaveBeenCalledTimes(1);
    expect(canal.atualizar).toHaveBeenCalledWith({ displayName: "Ana Torres" });
  });

  it("fechar com o nome inválido, ou já gravado, não manda nada", () => {
    const canal = porta();
    const vazio = render(<AccountIdentityTab identity={EU} />);
    fireEvent.change(campo(), { target: { value: "" } });
    vazio.unmount();
    expect(canal.atualizar).not.toHaveBeenCalled();
    const gravado = render(<AccountIdentityTab identity={EU} />);
    fireEvent.change(campo(), { target: { value: "Ana Torres" } });
    fireEvent.blur(campo());
    gravado.unmount();
    expect(canal.atualizar).toHaveBeenCalledTimes(1);
  });

  it("vazio não grava: o erro aparece no campo, uma vez", () => {
    const canal = porta();
    render(<AccountIdentityTab identity={EU} />);
    fireEvent.change(campo(), { target: { value: "   " } });
    fireEvent.blur(campo());
    expect(canal.atualizar).not.toHaveBeenCalled();
    expect(screen.getAllByText("Digite um nome de exibição.")).toHaveLength(1);
  });
});
