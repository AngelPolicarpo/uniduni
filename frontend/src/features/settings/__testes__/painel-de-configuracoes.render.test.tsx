// @vitest-environment jsdom
/**
 * A janela de Configurações não rola por inteiro. Um aviso `sr-only` é absoluto: fora do painel que
 * rola, ele esticava a janela, e a roda do mouse sobre a lista de seções levava embora o título e o X.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";
import { SettingsLayout } from "../SettingsLayout";

afterEach(cleanup);

it("o painel que rola é a referência do que está posicionado dentro dele", () => {
  render(
    <SettingsLayout title="Estúdio Norte" items={[{ id: "geral", label: "Geral" }]} activeId="geral" onSelect={() => undefined} onClose={() => undefined}>
      <p role="status" className="sr-only">Convite revogado</p>
    </SettingsLayout>,
  );
  const painel = screen.getByRole("tabpanel");
  expect(painel.className).toMatch(/(^| )overflow-y-auto( |$)/);
  expect(painel.className).toMatch(/(^| )relative( |$)/);
  expect(painel.contains(screen.getByRole("status"))).toBe(true);
});
