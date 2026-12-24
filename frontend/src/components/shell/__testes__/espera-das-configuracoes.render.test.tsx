// @vitest-environment jsdom
/**
 * A primeira abertura das configurações, enquanto o código delas chega. A espera punha um véu que
 * saía antes de o do modal entrar: a janela escurecia, clareava e escurecia de novo.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../features/settings/AccountSettings", () => ({ AccountSettings: () => null }));

import { useUiStore } from "../../../store/uiStore";
import { ShellOverlays } from "../ShellOverlays";

afterEach(cleanup);

it("a espera diz o que está abrindo, sem escurecer a janela", () => {
  useUiStore.setState({ overlay: "account-settings" });
  const { container } = render(<ShellOverlays community={undefined} />);
  expect(screen.getByRole("status").textContent).toBe("Abrindo as configurações…");
  expect(container.querySelector('[class*="overlay-scrim"]')).toBeNull();
});
