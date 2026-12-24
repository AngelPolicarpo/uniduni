// @vitest-environment jsdom
/** §5.9 — com movimento reduzido o anel fica parado: quem diz que a conta está abrindo é o texto. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../components/shell/AppShell", () => ({ AppShell: () => null }));

import { useIdentityStore } from "../../store/identityStore";
import { RootRoute } from "../RootRoute";

afterEach(cleanup);

it("enquanto o código da casca chega, a tela e o leitor de tela dizem o que está abrindo", () => {
  useIdentityStore.setState({ identity: { id: "aa".repeat(32), displayName: "Lia" } as never });
  render(<RootRoute />);
  expect(screen.getByRole("status").textContent).toBe("Abrindo a conta…");
});
