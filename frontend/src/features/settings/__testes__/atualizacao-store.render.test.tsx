// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useUpdateStore } from "../../../store/updateStore";
import { AccountAboutTab } from "../AccountAboutTab";

afterEach(() => {
  cleanup();
  useUpdateStore.setState(useUpdateStore.getInitialState());
});

it("encaminha quem instalou pela Store à biblioteca sem oferecer o instalador do GitHub", () => {
  useUpdateStore.setState({ status: { status: "store" }, inicializado: true, appVersion: "1.6.0" });
  render(<AccountAboutTab />);
  expect(screen.getByText("Versão 1.6.0")).toBeTruthy();
  expect(screen.getByText("Atualizado pela Microsoft Store")).toBeTruthy();
  expect(screen.queryByText(/GitHub/)).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
