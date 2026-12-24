// @vitest-environment jsdom
/**
 * §3.2 e §25.8 (L-2) — quem aceita criar a identidade sem o cofre do sistema precisa ver isso para
 * sempre, e não só na tela do aceite: o shell não tinha indicador nenhum.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { CoreStatus } from "../../../ipc/dto";
import { useSessao, type EstadoDaSessao } from "../../../live/sessao";
import { useUiStore } from "../../../store/uiStore";
import { Modal } from "../../ui/Modal";
import { TitleBar } from "../TitleBar";

const NOME = "Sua identidade está sem a proteção do cofre do sistema";
const inicial = { sessao: useSessao.getState(), ui: useUiStore.getState() };

function sessao(estado: EstadoDaSessao, keystore: CoreStatus["keystore"] = "insecure-fallback") {
  useSessao.setState({ estado, status: { keystore } as CoreStatus });
}

beforeEach(() => {
  useSessao.setState(inicial.sessao, true);
  useUiStore.setState(inicial.ui, true);
});
afterEach(cleanup);

it("sem o cofre, o escudo leva a Minha conta, na seção Privacidade", () => {
  sessao("pronto");
  render(<TitleBar />);
  fireEvent.click(screen.getByRole("button", { name: NOME }));
  expect(useUiStore.getState()).toMatchObject({ overlay: "account-settings", abaDaConta: "privacidade" });
});

it("continua ali enquanto o Uniduni reconecta", () => {
  sessao("reconectando");
  render(<TitleBar />);
  expect(screen.getByRole("button", { name: NOME })).toBeTruthy();
});

it.each<[string, EstadoDaSessao, CoreStatus["keystore"]]>([
  ["com o cofre", "pronto", "secure"],
  ["antes de haver identidade", "sem-identidade", "insecure-fallback"],
  ["na tela de falha, que não tem Minha conta", "falhou", "insecure-fallback"],
])("%s, nada aparece", (_, estado, keystore) => {
  sessao(estado, keystore);
  render(<TitleBar />);
  expect(screen.queryByRole("button", { name: NOME })).toBeNull();
});

it("com um modal aberto continua à vista, e não tira a pessoa do que ela preenchia", () => {
  sessao("pronto");
  render(
    <>
      <TitleBar />
      <Modal open onClose={vi.fn()} title="Criar comunidade">corpo</Modal>
    </>,
  );
  const dialogo = screen.getByRole("dialog");
  expect(dialogo.querySelector(".lucide-shield-off")).not.toBeNull();
  expect(within(dialogo).queryByRole("button", { name: NOME, hidden: true })).toBeNull();
});
