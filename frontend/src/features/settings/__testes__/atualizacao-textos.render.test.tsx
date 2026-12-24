// @vitest-environment jsdom
/**
 * Sobre e atualizações — o que o atualizador devolve cru (notas em HTML, erro em inglês com
 * endereço) e o que a tela diz. O caminho da Microsoft Store tem teste próprio.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useUpdateStore } from "../../../store/updateStore";
import type { UpdateStatus } from "../../../ipc/bridge";
import { AccountAboutTab } from "../AccountAboutTab";
import { lerNotasDaVersao, motivoDaFalhaDeAtualizacao } from "../textosDaAtualizacao";

afterEach(() => {
  cleanup();
  useUpdateStore.setState(useUpdateStore.getInitialState());
});

function abrir(status: UpdateStatus) {
  useUpdateStore.setState({ status, inicializado: true, appVersion: "1.7.0" });
  render(<AccountAboutTab />);
}

describe("notas da versão", () => {
  it("o HTML do feed vira título, item e texto, sem nenhuma tag", () => {
    expect(
      lerNotasDaVersao(
        "<p>A tela para de sumir.</p>\n<h2>Som</h2>\n<ul>\n<li><strong>No Windows</strong>, a janela\nnão leva som.</li>\n<li>Outro &amp; mais um.</li>\n</ul><script>alert(1)</script>",
      ),
    ).toEqual([
      { tipo: "texto", texto: "A tela para de sumir." },
      { tipo: "titulo", texto: "Som" },
      { tipo: "item", texto: "No Windows, a janela não leva som." },
      { tipo: "item", texto: "Outro & mais um." },
    ]);
  });

  it("texto simples continua legível, uma linha por linha", () => {
    expect(lerNotasDaVersao("Primeira.\n\nSegunda.").map((l) => l.texto)).toEqual(["Primeira.", "Segunda."]);
  });

  it("a versão disponível diz a data no formato do produto e mostra as notas", () => {
    abrir({
      status: "available",
      version: "1.8.0",
      releaseDate: "2026-12-20T15:00:00Z",
      releaseNotes: "<h2>Novidades</h2><ul><li>Rascunhos</li></ul>",
    });
    expect(screen.getByText("Publicada em 20 dez 2026")).toBeTruthy();
    const notas = screen.getByRole("region", { name: "Novidades da versão 1.8.0" });
    expect(notas.textContent).toContain("Rascunhos");
    expect(notas.textContent).not.toContain("<");
  });
});

describe("falha", () => {
  it("diz o que houve e o que fazer, com o erro do atualizador à parte", () => {
    const procurar = vi.fn(async () => {});
    useUpdateStore.setState({ verificarAtualizacao: procurar });
    abrir({ status: "error", message: "net::ERR_INTERNET_DISCONNECTED" });
    expect(screen.getByRole("status").textContent).toContain("Confira se este computador está na internet");
    expect(screen.getByRole("status").textContent).not.toContain("ERR_");
    expect(screen.getByText("net::ERR_INTERNET_DISCONNECTED").closest("details")?.open).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(procurar).toHaveBeenCalled();
  });

  it("cada causa conhecida tem a sua frase, e a desconhecida não assusta", () => {
    expect(motivoDaFalhaDeAtualizacao("ENOSPC: no space left on device, write")).toContain("espaço em disco");
    expect(motivoDaFalhaDeAtualizacao("sha512 checksum mismatch, expected abc")).toContain("chegou com problema");
    expect(motivoDaFalhaDeAtualizacao("getaddrinfo ENOTFOUND github.com")).toContain("internet");
    expect(motivoDaFalhaDeAtualizacao("Cannot find latest.yml")).toContain("continua funcionando");
  });
});

it("o download fala em unidades do produto", () => {
  abrir({ status: "downloading", percent: 42, transferred: 48_300_000, total: 115_400_000, bytesPerSecond: 3_120_000 });
  expect(screen.getByText("48,3 MB de 115,4 MB, a 3,1 MB/s")).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("42");
});

it("U-31: diz em que sistemas roda", () => {
  abrir({ status: "idle" });
  expect(screen.getByText("Este aplicativo roda em Windows e Linux. Não há versão para Mac.")).toBeTruthy();
});
