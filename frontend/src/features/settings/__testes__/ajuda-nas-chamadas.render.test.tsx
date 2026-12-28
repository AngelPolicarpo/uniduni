// @vitest-environment jsdom
/**
 * §17.7 — quando dois computadores não se ligam direto, outro leva a chamada entre eles. Aqui se escolhe se este ajuda, e
 * o que isso custa está dito ao lado.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import { portaDePreferencias } from "../../../testes/portaDePreferencias";
import { useSettingsStore } from "../../../store/settingsStore";
import { AccountNetworkTab } from "../AccountNetworkTab";

const inicial = useSettingsStore.getState();
beforeEach(() => useSettingsStore.setState(inicial, true));
afterEach(cleanup);

async function abre() {
  const porta = portaDePreferencias();
  useSettingsStore.getState().configurarEscrita(porta);
  await act(async () => void render(<AccountNetworkTab />));
  return porta;
}
const opcoes = () => screen.getAllByRole("radio") as HTMLInputElement[];

it("cada escolha vem com o efeito dela, e a que vale é a que o núcleo diz", async () => {
  await abre();
  const grupo = screen.getByRole("radiogroup", { name: "Quando este computador ajuda nas chamadas dos outros" });
  expect(opcoes().every((o) => grupo.contains(o))).toBe(true);
  expect(opcoes().map((o) => [o.getAttribute("aria-labelledby"), o.getAttribute("aria-describedby")].map((id) => document.getElementById(id!)?.textContent !== ""))).toEqual(
    Array(3).fill([true, true]),
  );
  expect(opcoes().map((o) => o.checked)).toEqual([true, false, false]);
  expect(grupo.parentElement?.textContent).toContain("até 5 GB por dia");
});

it("escolher vale na hora e vai ao núcleo", async () => {
  const porta = await abre();
  fireEvent.click(screen.getByRole("radio", { name: "Nunca" }));
  expect(opcoes().map((o) => o.checked)).toEqual([false, false, true]);
  expect(porta.setCallHelp.mock.calls).toEqual([["nunca"]]);
});

it("antes de o núcleo dizer o que vale, não se mostra uma escolha que talvez não seja a dela", async () => {
  useSettingsStore.getState().configurarEscrita(portaDePreferencias({ lerRede: () => new Promise(() => undefined) }));
  await act(async () => void render(<AccountNetworkTab />));
  expect(screen.queryByRole("radiogroup")).toBeNull();
});
