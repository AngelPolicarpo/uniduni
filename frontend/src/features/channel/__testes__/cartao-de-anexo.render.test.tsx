// @vitest-environment jsdom
/**
 * O cartão de anexo (§6, §11 B8, §13.4) em cada estado: o que ele diz e que ação oferece.
 *
 * "Baixar" era um link de 35×16 px que parecia texto; a falha de `blob.download` era engolida;
 * o arquivo com 100% e ainda em conferência já oferecia "Abrir"; e o corrompido depois do 100%
 * ficava sem ação nenhuma.
 */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AttachmentCard } from "../AttachmentCard";
import { quemTem } from "../quemTem";
import { IpcCommandError } from "../../../ipc/frames";
import { useDownloadStore } from "../../../store/downloadStore";
import type { Attachment } from "../../../domain/types";

const api = vi.hoisted(() => ({
  blobDownload: vi.fn<() => Promise<unknown>>(),
  blobCancel: vi.fn<() => Promise<unknown>>(),
  blobReveal: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../../ipc/api", () => ({ api }));

function anexo(extra: Partial<Attachment> = {}): Attachment {
  return {
    id: "b1",
    name: "aula-webrtc-completa-do-primeiro-semestre.mp4",
    sizeBytes: 1_240_000_000,
    kind: "video",
    downloadProgress: 0,
    revealMode: "open",
    origem: {
      communityId: "c1",
      blobsCoreKey: "aa".repeat(32),
      blobId: { byteOffset: 0, blockOffset: 0, blockLength: 20, byteLength: 1_240_000_000 },
    },
    ...extra,
  };
}

const texto = () => document.body.textContent ?? "";
const recusa = (code: string) => new IpcCommandError({ code, message: code });

beforeEach(() => {
  vi.clearAllMocks();
  api.blobDownload.mockResolvedValue({});
  api.blobCancel.mockResolvedValue({});
  api.blobReveal.mockResolvedValue({});
  useDownloadStore.getState().reset();
});
afterEach(cleanup);

it("quem tem o arquivo: conta pessoas, e não afirma nada sem saber de ninguém", () => {
  expect([undefined, 0, 1, 2].map(quemTem)).toEqual([null, null, "1 pessoa conectada", "2 pessoas conectadas"]);
});

describe("cartão de anexo", () => {
  it("em repouso: tamanho e “Baixar”; baixando: quem tem, progresso e “Cancelar download”", () => {
    const { rerender } = render(<AttachmentCard attachment={anexo()} />);
    expect(texto()).toContain("1,24 GB");
    fireEvent.click(screen.getByRole("button", { name: "Baixar" }));
    expect(api.blobDownload).toHaveBeenCalledTimes(1);
    expect(texto()).toContain("procurando quem tem o arquivo…");

    useDownloadStore.getState().aplicarProgresso("b1", 62, 3);
    rerender(<AttachmentCard attachment={anexo()} />);
    expect(texto()).toContain("3 pessoas conectadas");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("62");
    expect(screen.queryByRole("button", { name: "Baixar" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Cancelar download" }));
    expect(texto()).toContain("1,24 GB · Download cancelado");
    expect(screen.getByRole("button", { name: "Baixar de novo" })).toBeTruthy();
  });

  it("alguém cai no meio: o aviso conta pessoas e some quando a contagem muda", () => {
    useDownloadStore.getState().iniciar(anexo());
    useDownloadStore.getState().aplicarProgresso("b1", 30, 3);
    useDownloadStore.getState().aplicarPeerLost("b1", 2);
    const { rerender } = render(<AttachmentCard attachment={anexo()} />);
    expect(texto()).toContain("1 pessoa desconectou, continuando com 2");

    useDownloadStore.getState().aplicarProgresso("b1", 40, 1);
    rerender(<AttachmentCard attachment={anexo()} />);
    expect(texto()).toContain("1 pessoa conectada");
    expect(texto()).not.toContain("desconectou");
  });

  it("100% com a conferência pendente não oferece abrir; concluído oferece", () => {
    useDownloadStore.getState().iniciar(anexo());
    useDownloadStore.getState().aplicarProgresso("b1", 100, 1);
    const { rerender } = render(<AttachmentCard attachment={anexo()} />);
    expect(texto()).toContain("conferindo o arquivo…");
    expect(screen.queryByRole("button", { name: "Abrir" })).toBeNull();

    useDownloadStore.getState().aplicarConcluido("b1");
    rerender(<AttachmentCard attachment={anexo()} />);
    expect(screen.getByRole("button", { name: "Abrir" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mostrar na pasta" })).toBeTruthy();
  });

  it("corrompido depois do 100%: diz o que houve e deixa tentar novamente", () => {
    useDownloadStore.getState().iniciar(anexo());
    useDownloadStore.getState().aplicarProgresso("b1", 100, 1);
    useDownloadStore.getState().aplicarCorrompido("b1", "hash");
    render(<AttachmentCard attachment={anexo()} />);
    expect(screen.getByRole("alert").textContent).toContain("corrompido");
    expect(screen.queryByRole("button", { name: "Abrir" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(api.blobDownload).toHaveBeenCalledTimes(2);
  });

  it("sem ninguém com o arquivo, o download espera sozinho: o tamanho continua à vista, e dá para desistir", async () => {
    render(<AttachmentCard attachment={anexo()} />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar" }));
    act(() => useDownloadStore.getState().aplicarIndisponivel("b1"));
    expect(texto()).toContain("Ninguém com este arquivo está online agora. O download começa sozinho quando alguém aparecer.");
    expect(texto()).toContain("1,24 GB");
    expect(screen.queryByRole("button", { name: "Baixar" })).toBeNull();

    // Alguém apareceu, sem ninguém clicar em nada.
    act(() => useDownloadStore.getState().aplicarProgresso("b1", 10, 1));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("10");

    act(() => useDownloadStore.getState().aplicarIndisponivel("b1"));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(api.blobCancel).toHaveBeenCalledTimes(1);
    expect(texto()).toContain("Download cancelado");
  });

  it("ao reabrir o app, o que ficou esperando diz que espera", () => {
    render(<AttachmentCard attachment={anexo({ esperando: true })} />);
    expect(texto()).toContain("O download começa sozinho quando alguém aparecer.");
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeTruthy();
  });

  it.each([
    ["E_NOT_FOUND", "Não foi possível baixar o arquivo."],
    ["E_STORAGE_FULL", "Não há espaço em disco para este arquivo."],
  ])("o núcleo recusa o download (%s): o cartão diz o que houve, sem código", async (code, frase) => {
    api.blobDownload.mockRejectedValue(recusa(code));
    render(<AttachmentCard attachment={anexo()} />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar" }));
    expect((await screen.findByRole("alert")).textContent).toBe(frase);
    expect(texto()).not.toContain("E_");
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });

  it("o que o Uniduni não abre sai com aviso de origem e só com “Mostrar na pasta” (§13.6 regra 2)", () => {
    const programa = anexo({ name: "instalador.exe", kind: "other", downloadProgress: 100, revealMode: "folder" });
    const { rerender } = render(<AttachmentCard attachment={programa} />);
    expect(texto()).toContain("Só abra pela pasta se você confia em quem enviou.");
    expect(screen.queryByRole("button", { name: "Abrir" })).toBeNull();
    expect(screen.getByRole("button", { name: "Mostrar na pasta" })).toBeTruthy();

    // O arquivo é meu: não foi baixado, e não há de quem desconfiar.
    rerender(<AttachmentCard attachment={programa} own />);
    expect(texto()).not.toContain("confia");
    expect(texto()).not.toContain("Baixado");
    expect(texto()).toContain("Disponibilizando para outros");
  });

  it("a recusa ao abrir aparece no cartão; desistir da caixa do sistema não é erro", async () => {
    api.blobReveal.mockRejectedValueOnce(recusa("E_CANCELLED"));
    render(<AttachmentCard attachment={anexo({ downloadProgress: 100 })} />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir" }));
    await Promise.resolve();
    expect(screen.queryByRole("alert")).toBeNull();

    api.blobReveal.mockRejectedValueOnce(recusa("E_NOT_DOWNLOADED"));
    fireEvent.click(screen.getByRole("button", { name: "Abrir" }));
    expect((await screen.findByRole("alert")).textContent).toBe("O arquivo não está mais neste computador.");
  });
});
