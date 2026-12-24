// @vitest-environment jsdom
/** A faixa de atualização acompanha o download que ela mesma começou, inclusive quando ele falha. */
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUpdateStore } from "../../../store/updateStore";
import type { UpdateStatus } from "../../../ipc/bridge";
import { UpdateNotificationBanner } from "../UpdateNotificationBanner";

const chegar = (status: UpdateStatus) =>
  act(() => useUpdateStore.setState({ status, baixando: status.status === "downloading" }));
const progresso = (percent: number): UpdateStatus => ({
  status: "downloading",
  percent,
  transferred: percent,
  total: 100,
  bytesPerSecond: 1,
});
const faixa = () => screen.queryByRole("complementary", { name: "Aviso de atualização" });

beforeEach(() => {
  useUpdateStore.setState({
    status: { status: "available", version: "1.8.0" },
    baixando: false,
    inicializado: true,
    baixarAtualizacao: vi.fn(async () => undefined),
    verificarAtualizacao: vi.fn(async () => undefined),
  });
});
afterEach(cleanup);

describe("faixa de atualização", () => {
  it("quem baixa por ela vê o download andar e o fim dele", async () => {
    render(<UpdateNotificationBanner />);
    await userEvent.click(screen.getByRole("button", { name: "Baixar" }));
    chegar(progresso(42));
    expect(faixa()?.textContent).toContain("Baixando a versão 1.8.0: 42%");
    expect(screen.queryByRole("button", { name: "Dispensar aviso de atualização" })).toBeNull();
    chegar({ status: "ready", version: "1.8.0" });
    expect(screen.getByRole("button", { name: "Reiniciar agora" })).toBeTruthy();
  });

  it("a falha do download é dita em português, com a saída ao lado", async () => {
    render(<UpdateNotificationBanner />);
    await userEvent.click(screen.getByRole("button", { name: "Baixar" }));
    chegar({ status: "error", message: "net::ERR_INTERNET_DISCONNECTED" });
    expect(faixa()?.textContent).toContain("Não foi possível baixar a versão 1.8.0.");
    expect(faixa()?.textContent).not.toContain("net::");
    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(useUpdateStore.getState().verificarAtualizacao).toHaveBeenCalled();
    // Dispensar a falha não cala a versão.
    await userEvent.click(screen.getByRole("button", { name: "Dispensar aviso de atualização" }));
    expect(faixa()).toBeNull();
    chegar({ status: "available", version: "1.8.0" });
    expect(faixa()).not.toBeNull();
  });

  it("a busca automática que falha e o download começado em outro lugar não abrem a faixa", () => {
    render(<UpdateNotificationBanner />);
    chegar({ status: "error", message: "HttpError: 503" });
    expect(faixa()).toBeNull();
    chegar(progresso(10));
    expect(faixa()).toBeNull();
  });
});
