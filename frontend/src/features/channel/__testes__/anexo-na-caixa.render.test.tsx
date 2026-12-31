// @vitest-environment jsdom
/**
 * O anexo da próxima mensagem, da escolha ao envio (§9 2.1 · `backend-v2.md` §13.2), igual no canal,
 * na thread e na conversa direta. A caixa dizia "Preparando o anexo…" sem nome, sem tamanho e sem
 * como desistir; a recusa era um aviso longe dali; e colar ou soltar um arquivo não dava resposta.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

type Comando = (arg: unknown) => Promise<unknown>;
const nucleo = vi.hoisted(() => ({
  filePickForAttachment: vi.fn<Comando>(), blobStage: vi.fn<Comando>(), dmSend: vi.fn<Comando>(),
  fileStageImage: vi.fn<(escopo: string, bytes: ArrayBuffer) => Promise<unknown>>(),
}));
vi.mock("../../../ipc/api", () => ({
  api: new Proxy(nucleo as Record<string, unknown>, {
    get: (alvo, comando: string) => alvo[comando] ?? (async () => Promise.reject(new Error(`fora deste teste: ${comando}`))),
  }),
  cliente: { subscribe: vi.fn(), onResync: vi.fn(), handleCoreEpoch: vi.fn() },
}));

import type { Channel } from "../../../domain/types";
import type { StagedAttachmentDto } from "../../../ipc/dto";
import { IpcCommandError } from "../../../ipc/frames";
import { NOME_DE_ARQUIVO_RECUSADO } from "../../../live/recusas";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useMessageStore } from "../../../store/messageStore";
import { ContextoRascunhos, criarRascunhos, destinoDm, useApagarRascunho } from "../../../store/rascunhos";
import { useToastStore } from "../../../store/toastStore";
import { DmComposer } from "../../dm/DmComposer";
import { Composer } from "../Composer";

const canal = (communityId = "c1") =>
  ({
    id: `ch-${communityId}`, communityId, name: "geral", type: "text",
    myPermissions: communityId === "sem-anexo" ? ["send_messages"] : ["send_messages", "attach_files"],
  }) as unknown as Channel;
const send = vi.fn(async (_: { content: string; attachment?: unknown }) => undefined);
const doCanal = () => send.mock.calls.map(([m]) => [m.content, m.attachment]);
const daDireta = () => nucleo.dmSend.mock.calls.map(([m]) => [(m as { content: string }).content, (m as { attachment?: unknown }).attachment]);

const guardado = (name: string): StagedAttachmentDto => ({
  blobsCoreKey: "ab".repeat(32), blobId: { byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 9 },
  name, sizeBytes: 2_480_000, kind: 3, hash: "cd".repeat(32),
});
const recusa = (code: string) => new IpcCommandError({ code, message: code });

/** Um `blob.stage` que só termina quando o teste manda. */
function preparo() {
  let concluir!: (a: StagedAttachmentDto) => void;
  let recusar!: (code: string) => void;
  nucleo.blobStage.mockReturnValueOnce(
    new Promise((ok, falha) => {
      concluir = ok;
      recusar = (code) => falha(recusa(code));
    }),
  );
  return { concluir: (nome: string) => act(async () => concluir(guardado(nome))), recusar: (code: string) => act(async () => recusar(code)) };
}
/** O arquivo que a pessoa vai escolher na caixa do sistema. */
const vaiEscolher = (name: string) =>
  nucleo.filePickForAttachment.mockResolvedValueOnce({ ticketId: `t-${name}`, name, sizeBytes: 2_480_000, kind: 3 });

const campo = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const botao = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const clicar = (name: string) => act(async () => void fireEvent.click(botao(name)));
const escrever = (value: string) => fireEvent.change(campo(), { target: { value } });
const enter = () => act(async () => void fireEvent.keyDown(campo(), { key: "Enter" }));
const naTela = (texto: string | RegExp) => screen.queryByText(texto) !== null;
const avisos = () => useToastStore.getState().toasts.map((t) => t.message);
const bytes = new ArrayBuffer(8);
const png = Object.assign(new File([bytes], "captura.png", { type: "image/png" }), { arrayBuffer: async () => bytes });
const colar = (types: string[], files: File[] = [], texto = "") =>
  fireEvent.paste(campo(), { clipboardData: { types, files, getData: () => texto } });
const imagemPronta = { ticketId: "t-png", attachment: { ...guardado("imagem-colada.png"), kind: 0 } };

beforeEach(() => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:miniatura");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  for (const f of [...Object.values(nucleo), send]) f.mockReset();
  nucleo.dmSend.mockResolvedValue({ messageId: "m1", ordSum: 1 });
  send.mockResolvedValue(undefined);
  useMessageStore.setState({ send: send as never });
  const canais = ["c1", "c2", "sem-anexo"].map(canal);
  useCommunityStore.setState({ remote: { ...ESPELHO_VAZIO, channels: Object.fromEntries(canais.map((c) => [c.id, c])) } });
  useToastStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// `backend-v2.md` §31.14 (emenda de 2026-12-25): só acontece na conversa direta, depois do backup.
it("na conversa direta, o anexo que ainda não é seguro diz do que depende, e o texto segue", async () => {
  const frase = "Os anexos desta conversa voltam quando a outra pessoa se conectar com o Uniduni atualizado.";
  nucleo.filePickForAttachment.mockRejectedValueOnce(recusa("E_DM_FORKED"));
  render(<DmComposer conversationId="d1" nomeDoPar="Bia" desabilitado={false} />);
  escrever("oi");
  await clicar("Anexar arquivo");
  expect(naTela(frase)).toBe(true);
  await enter();
  expect(daDireta()).toEqual([["oi", undefined]]);
});

describe.each([
  { onde: "no canal", tela: <Composer channel={canal()} />, escopo: "c1", saiu: doCanal },
  { onde: "na thread", tela: <Composer channel={canal()} threadId="t1" />, escopo: "c1", saiu: doCanal },
  { onde: "na conversa direta", tela: <DmComposer conversationId="d1" nomeDoPar="Bia" desabilitado={false} />, escopo: "d1", saiu: daDireta },
])("$onde", ({ tela, escopo, saiu }) => {
  it("escolhido, o arquivo aparece na hora com nome e tamanho, e a mensagem espera ele ficar pronto", async () => {
    const stage = preparo();
    vaiEscolher("cartaz-final.pdf");
    render(tela);
    escrever("olha");
    await clicar("Anexar arquivo");

    expect(nucleo.filePickForAttachment).toHaveBeenCalledWith(escopo);
    expect(nucleo.blobStage).toHaveBeenCalledWith("t-cartaz-final.pdf");
    expect([naTela("cartaz-final.pdf"), naTela("2,5 MB · preparando…")]).toEqual([true, true]);
    expect(document.activeElement).toBe(campo());
    await enter();
    expect(saiu()).toEqual([]);
    expect(botao("Enviar mensagem").disabled).toBe(true);

    await stage.concluir("cartaz-final.pdf");
    expect(naTela(/pronto para enviar/)).toBe(true);
    await enter();
    expect(saiu()).toEqual([
      ["olha", saiu === doCanal
        ? { ticketId: "t-cartaz-final.pdf", nome: "cartaz-final.pdf", tamanho: 2_480_000, kind: 3, hash: "cd".repeat(32) }
        : guardado("cartaz-final.pdf")],
    ]);
    expect(naTela("cartaz-final.pdf")).toBe(false);
  });

  it("envia um PDF sem legenda, mantendo o texto exigido pelos dois registros", async () => {
    nucleo.blobStage.mockResolvedValueOnce(guardado("cartaz-final.pdf"));
    vaiEscolher("cartaz-final.pdf");
    render(tela);
    await clicar("Anexar arquivo");
    expect(naTela(/pronto para enviar/)).toBe(true);
    expect(botao("Enviar mensagem").disabled).toBe(false);
    escrever("  ");
    await enter();
    expect(saiu()).toEqual([["Documento", expect.any(Object)]]);
    expect(naTela("cartaz-final.pdf")).toBe(false);
    expect(botao("Enviar mensagem").disabled).toBe(true);
  });

  it("mantém a colagem só no rascunho até Enter e envia a imagem sem legenda", async () => {
    nucleo.fileStageImage.mockResolvedValueOnce(imagemPronta);
    render(tela);
    expect(colar(["Files"], [png])).toBe(false);
    expect(naTela("Imagem colada")).toBe(true);
    expect(URL.createObjectURL).toHaveBeenCalledWith(png);
    expect(nucleo.fileStageImage).not.toHaveBeenCalled();
    expect(saiu()).toEqual([]);
    await enter();
    expect(nucleo.fileStageImage).toHaveBeenCalledWith(escopo, bytes);
    expect(saiu()).toEqual([["Imagem", saiu === doCanal
      ? expect.objectContaining({ ticketId: "t-png", nome: "imagem-colada.png" })
      : imagemPronta.attachment]]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:miniatura");
    expect(naTela("Imagem colada")).toBe(false);
  });

  it("remover uma colagem preserva o texto, que vira a legenda da próxima", async () => {
    render(tela);
    escrever("uma legenda");
    colar(["Files"], [png]);
    await clicar("Remover anexo");
    expect(nucleo.fileStageImage).not.toHaveBeenCalled();
    expect(campo().value).toBe("uma legenda");
    nucleo.fileStageImage.mockResolvedValueOnce(imagemPronta);
    colar(["Files"], [png]);
    await clicar("Enviar mensagem");
    expect(saiu()).toEqual([["uma legenda", expect.any(Object)]]);
  });

  it("cancelar a colagem em preparo impede o envio da imagem e da legenda", async () => {
    let terminar!: (v: unknown) => void;
    nucleo.fileStageImage.mockReturnValueOnce(new Promise((resolve) => { terminar = resolve; }));
    render(tela);
    escrever("rever");
    colar(["Files"], [png]);
    await enter();
    await enter();
    expect(nucleo.fileStageImage).toHaveBeenCalledTimes(1);
    await clicar("Cancelar anexo");
    await act(async () => terminar(imagemPronta));
    expect(saiu()).toEqual([]);
    expect(campo().value).toBe("rever");
    expect(naTela("imagem-colada.png")).toBe(false);
  });

  it("dá para desistir no meio: a mensagem sai sem ele, e o que o núcleo termina depois não volta", async () => {
    const stage = preparo();
    vaiEscolher("cartaz-final.pdf");
    render(tela);
    escrever("olha");
    await clicar("Anexar arquivo");
    await clicar("Cancelar anexo");

    expect(naTela("cartaz-final.pdf")).toBe(false);
    expect(botao("Anexar arquivo").disabled).toBe(false);
    expect(document.activeElement).toBe(campo());
    await enter();
    expect(saiu()).toEqual([["olha", undefined]]);
    await stage.concluir("cartaz-final.pdf");
    expect(naTela("cartaz-final.pdf")).toBe(false);
  });

  it("a recusa diz o motivo ali mesmo, não segura o texto e some na próxima escolha", async () => {
    nucleo.filePickForAttachment.mockRejectedValueOnce(recusa("E_ATTACHMENT_TOO_LARGE"));
    render(tela);
    await clicar("Anexar arquivo");
    expect(naTela("O arquivo está vazio.")).toBe(true);

    nucleo.filePickForAttachment.mockRejectedValueOnce(recusa("E_VALIDATION"));
    await clicar("Anexar arquivo");
    expect([naTela("O arquivo está vazio."), naTela(NOME_DE_ARQUIVO_RECUSADO)]).toEqual([false, true]);
    await clicar("Fechar aviso");
    expect(naTela(NOME_DE_ARQUIVO_RECUSADO)).toBe(false);

    const stage = preparo();
    vaiEscolher("cartaz-final.pdf");
    await clicar("Anexar arquivo");
    await stage.recusar("E_STORAGE_FULL");
    expect([naTela("cartaz-final.pdf"), naTela("Sem espaço em disco para guardar este anexo.")]).toEqual([false, true]);
    escrever("vai sem ele");
    await enter();
    expect(saiu()).toEqual([["vai sem ele", undefined]]);
    expect(naTela("Sem espaço em disco para guardar este anexo.")).toBe(false);
    expect(avisos()).toEqual([]);
  });

  it("fechar a caixa do sistema sem escolher não diz nada", async () => {
    nucleo.filePickForAttachment.mockRejectedValueOnce(recusa("E_CANCELLED"));
    render(tela);
    await clicar("Anexar arquivo");
    expect(botao("Anexar arquivo").disabled).toBe(false);
    expect([naTela(/preparando/), screen.queryByRole("button", { name: "Fechar aviso" })]).toEqual([false, null]);
    expect(avisos()).toEqual([]);
  });

  // Cancelar não interrompe o núcleo, que guarda um arquivo por vez em cada core (§13.2).
  it.each(["concluir", "recusar"] as const)("desistiu e escolheu outro: o núcleo %s o primeiro não mexe no segundo", async (fim) => {
    const primeiro = preparo();
    const segundo = preparo();
    vaiEscolher("errado.pdf");
    vaiEscolher("certo.pdf");
    render(tela);
    escrever("olha");
    await clicar("Anexar arquivo");
    await clicar("Cancelar anexo");
    await clicar("Anexar arquivo");
    expect([naTela("certo.pdf"), naTela(/preparando…/)]).toEqual([true, true]);

    await primeiro[fim](fim === "concluir" ? "errado.pdf" : "E_FILE_UNREADABLE");
    expect([naTela("certo.pdf"), naTela(/preparando…/), naTela("Não foi possível ler o arquivo.")]).toEqual([true, true, false]);
    await segundo.concluir("certo.pdf");
    expect([naTela("certo.pdf"), naTela(/pronto para enviar/)]).toEqual([true, true]);
  });
});

it("a conversa esquecida no meio do preparo não ganha o arquivo de volta (L-25)", async () => {
  const stage = preparo();
  vaiEscolher("contrato.pdf");
  function Esquecer() {
    const apagar = useApagarRascunho();
    return <button type="button" onClick={() => apagar(destinoDm("d1"))}>esquecer</button>;
  }
  const rascunhos = criarRascunhos();
  render(
    <ContextoRascunhos.Provider value={rascunhos}>
      <DmComposer conversationId="d1" nomeDoPar="Bia" desabilitado={false} />
      <Esquecer />
    </ContextoRascunhos.Provider>,
  );
  await clicar("Anexar arquivo");
  expect(naTela("contrato.pdf")).toBe(true);
  await clicar("esquecer");
  await stage.concluir("contrato.pdf");
  expect(naTela("contrato.pdf")).toBe(false);
  expect(rascunhos.getState()).toEqual({});
});

describe("colar imagem, colar texto e soltar arquivos", () => {
  const APONTA = "Para anexar, use o clipe";
  const soltar = (alvo: Element, types: string[], files: File[] = []) =>
    [fireEvent.dragOver(alvo, { dataTransfer: { types, files } }), fireEvent.drop(alvo, { dataTransfer: { types, files } })];

  it("o arquivo copiado não escreve o próprio caminho no campo", () => {
    render(<Composer channel={canal()} />);
    expect(colar(["text/plain", "text/uri-list", "Files"], [png])).toBe(false);
    expect(naTela("Imagem colada")).toBe(true);
    expect(avisos()).toEqual([]);
    expect(nucleo.filePickForAttachment).not.toHaveBeenCalled();
  });

  it("aceita a imagem em items quando o navegador inclui o endereço dela em texto", () => {
    render(<Composer channel={canal()} />);
    const clipboardData = {
      types: ["Files", "text/html", "text/plain"],
      items: [{ kind: "file", getAsFile: () => png }],
      getData: (tipo: string) => tipo === "text/plain" ? "https://example.org/a.png" : '<img src="https://example.org/a.png">',
    };
    expect(fireEvent.paste(campo(), { clipboardData })).toBe(false);
    expect(naTela("Imagem colada")).toBe(true);
    expect(campo().value).toBe("");
    expect(nucleo.fileStageImage).not.toHaveBeenCalled();
  });

  it.each([[0, "Imagem"], [1, "Vídeo"], [2, "Áudio"], [4, "Arquivo"], [5, "Arquivo"]] as const)(
    "envia o tipo %i pelo botão sem legenda e sem transformar o nome em menção", async (kind, rotulo) => {
      const nome = "@todos.bin";
      nucleo.blobStage.mockResolvedValueOnce({ ...guardado(nome), kind });
      vaiEscolher(nome);
      render(<Composer channel={canal()} />);
      await clicar("Anexar arquivo");
      await clicar("Enviar mensagem");
      expect(doCanal()).toEqual([[rotulo, expect.objectContaining({ kind, nome })]]);
    },
  );

  it("recusa imagens grandes, múltiplas ou inválidas, sem publicar a legenda sozinha", async () => {
    render(<Composer channel={canal()} />);
    escrever("meu texto");
    colar(["Files"], [png, png]);
    expect(avisos()).toEqual(["Cole uma imagem por vez."]);
    colar(["Files"], [Object.defineProperty(new File([], "grande.png", { type: "image/png" }), "size", { value: 32 * 1024 * 1024 + 1 })]);
    expect(naTela(/acima de 32 MB/)).toBe(true);
    expect(nucleo.fileStageImage).not.toHaveBeenCalled();
    nucleo.fileStageImage.mockRejectedValueOnce(recusa("E_IMAGE_INVALID"));
    colar(["Files"], [png]);
    await enter();
    expect(naTela(/Não foi possível ler a imagem colada/)).toBe(true);
    expect(doCanal()).toEqual([]);
    expect(campo().value).toBe("meu texto");
  });

  it("texto continua colando, mesmo o de planilha, que traz uma imagem junto", () => {
    render(<Composer channel={canal()} />);
    expect(colar(["text/plain"])).toBe(true);
    expect(colar(["text/plain", "text/html", "Files"], [png], "célula")).toBe(true);
    expect(avisos()).toEqual([]);
  });

  it("soltar vale na conversa inteira, e o texto arrastado continua sendo do campo", () => {
    render(
      <section>
        <p>uma mensagem</p>
        <DmComposer conversationId="d1" nomeDoPar="Bia" desabilitado={false} />
      </section>,
    );
    expect(soltar(screen.getByText("uma mensagem"), ["Files"], [png])).toEqual([false, false]);
    expect(avisos()).toEqual([APONTA]);
    expect(soltar(campo(), ["text/plain"])).toEqual([true, true]);
    expect(avisos()).toEqual([APONTA]);
  });

  it("quem não pode anexar, ou já anexou, ouve isso, e não um caminho fechado", async () => {
    const { rerender } = render(<Composer channel={canal("sem-anexo")} />);
    colar(["Files"], [png]);
    expect(avisos()).toEqual(["Você não pode anexar arquivos aqui"]);

    const stage = preparo();
    vaiEscolher("cartaz-final.pdf");
    rerender(<Composer channel={canal("c2")} />);
    await clicar("Anexar arquivo");
    colar(["Files"], [png]);
    expect(avisos().at(-1)).toBe("Cada mensagem leva um arquivo só");
    await stage.concluir("cartaz-final.pdf");
  });
});
