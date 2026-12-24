// @vitest-environment jsdom
/**
 * §31.9 regra 5 — quem pode abrir uma conversa comigo. É uma escolha só: anda por setas, tem marca
 * além da cor (§5.4) e diz o custo junto da opção. Eram dois botões, e só a borda dizia qual valia.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../ipc/api", () => ({
  api: {
    dmPrefs: vi.fn(() => Promise.resolve({ contactPolicy: "anyone" })),
    dmSetContactPolicy: vi.fn(() => Promise.resolve({})),
  },
  cliente: { subscribe: vi.fn() },
}));

import { api } from "../../../ipc/api";
import { useDmStore } from "../../../store/dmStore";
import { DmContactPolicySection } from "../DmContactPolicySection";

const qualquer = () => screen.getByRole<HTMLInputElement>("radio", { name: "Qualquer pessoa" });
const emComum = () => screen.getByRole<HTMLInputElement>("radio", { name: "Só quem tem comunidade em comum" });

beforeEach(() => {
  vi.clearAllMocks();
  useDmStore.setState(useDmStore.getInitialState(), true);
});
afterEach(cleanup);

it("é um grupo de escolha única, com uma opção marcada", () => {
  render(<DmContactPolicySection />);
  expect(screen.getByRole("radiogroup", { name: "Quem pode abrir uma conversa com você" })).toBeTruthy();
  expect([qualquer().checked, emComum().checked]).toEqual([true, false]);
});

it("o custo de restringir está na descrição da própria opção", () => {
  render(<DmContactPolicySection />);
  const id = emComum().getAttribute("aria-describedby")!;
  expect(document.getElementById(id)!.textContent).toContain("Ninguém de fora consegue falar com você pela primeira vez");
});

it("uma parada de Tab, e a seta troca a escolha", async () => {
  const pessoa = userEvent.setup();
  render(<DmContactPolicySection />);
  await pessoa.tab();
  expect(document.activeElement).toBe(qualquer());
  await pessoa.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(emComum());
  expect(api.dmSetContactPolicy).toHaveBeenCalledExactlyOnceWith("shared-community");
  await waitFor(() => expect(emComum().checked).toBe(true));
});

it("se não deu para salvar, continua marcada a que vale", async () => {
  vi.mocked(api.dmSetContactPolicy).mockRejectedValueOnce({ code: "E_INTERNAL" });
  render(<DmContactPolicySection />);
  await userEvent.click(screen.getByText("Só quem tem comunidade em comum"));
  await waitFor(() => expect(api.dmSetContactPolicy).toHaveBeenCalled());
  expect([qualquer().checked, emComum().checked]).toEqual([true, false]);
});
