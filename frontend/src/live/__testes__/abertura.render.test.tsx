// @vitest-environment jsdom
/**
 * Da porta que chega à primeira tela, com a ponte, o cliente e a sessão de verdade; só o núcleo é de mentira. A porta
 * vem antes de ele abrir os bancos, e o aviso de que ele reiniciou vem antes da porta: é a ordem de toda troca de conta.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../testes/dialogoJsdom";
import type { FrameFromCore, FrameToCore, RendererPort } from "../../ipc/frames";

vi.mock("../../components/shell/AppShell", () => ({ AppShell: () => <p>o shell</p> }));

const ANA = { key: "ab".repeat(32), handle: "@abcd-2345", displayName: "Ana", avatarColor: 0, presence: "online", createdAt: 0 };

/** Um núcleo: nasce com a porta na mão, e só ouve depois de aberto. */
class Nucleo {
  /** O que lhe mandaram antes de ele ouvir. */
  readonly perdidos: FrameToCore[] = [];
  readonly pedidos: string[] = [];
  readonly topicos: string[] = [];
  #fala: ((ev: { data: unknown }) => void) | null = null;
  #aberto = false;
  /** Quanto leva para responder; `Infinity` é o que está de pé e não responde. */
  demoraMs = 1;
  #subs = new Map<string, number>();
  readonly epoch: number;
  conta: typeof ANA | null;
  readonly porta: RendererPort = {
    postMessage: (f: FrameToCore) => void setTimeout(() => this.#chegou(f), 1),
    addEventListener: (_t: "message", ouve: (ev: { data: unknown }) => void) => { this.#fala = ouve; },
    start: () => undefined,
  };

  aoAssinar: (topico: string) => void = () => undefined;

  constructor(epoch: number, conta: typeof ANA | null) {
    this.epoch = epoch;
    this.conta = conta;
  }

  #diz(f: Record<string, unknown>, emMs = 1): void {
    setTimeout(() => this.#fala?.({ data: { epoch: this.epoch, ...f } as unknown as FrameFromCore }), emMs);
  }

  emite(topic: string, data: unknown, evSeq = 1): void {
    const subId = this.#subs.get(topic);
    if (subId !== undefined) this.#diz({ t: "ev", subId, evSeq, topic, data });
  }

  abre(): void {
    this.#aberto = true;
    this.#diz({ t: "hello", coreVersion: "teste", opVersion: 3, schemaVersion: 13 });
  }

  #chegou(f: FrameToCore): void {
    if (!this.#aberto) return void this.perdidos.push(f);
    if (f.t === "sub") {
      this.topicos.push(f.topic);
      this.#subs.set(f.topic, f.id);
      this.#diz({ t: "subOk", id: f.id, subId: f.id });
      this.aoAssinar(f.topic);
      return;
    }
    if (f.t !== "req") return;
    this.pedidos.push(f.cmd);
    if (this.demoraMs === Infinity) return;
    const responde = (data: unknown) => this.#diz({ t: "res", id: f.id, ok: true, data }, this.demoraMs);
    if (f.cmd === "core.status") {
      responde({
        phase: this.conta === null ? "awaiting-identity" : "ready", epoch: this.epoch, coreVersion: "teste", opVersion: 3,
        manifestSchemaVersion: 1, viewSchemaVersion: 1, keystore: "secure", buildChannel: "prod", storage: "ok",
      });
    } else if (f.cmd === "query.identity") responde(this.conta);
    else if (f.cmd === "identity.create") {
      this.conta = { ...ANA, displayName: (f.arg as { displayName: string }).displayName };
      responde({ publicKey: ANA.key, handle: ANA.handle, createdAt: 0 });
    } else if (f.cmd === "query.communities") responde([]);
  }
}

const passa = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** O shell entrega a porta à página. */
const entrega = (n: Nucleo) => window.dispatchEvent(Object.assign(new Event("message"), { data: { tipo: "ipc-r-port" }, ports: [n.porta] }));
/** O shell avisa que o núcleo saiu, e com que número vem o próximo. */
const reiniciou = (epoch: number) => window.dispatchEvent(new CustomEvent("core-epoch", { detail: { epoch } }));
const ve = (texto: RegExp | string) => screen.queryByText(texto) !== null;

/** Tudo o que passou pela tela, sem repetir o que não mudou. */
let telas: string[] = [];
let olha: ReturnType<typeof setInterval>;
function tela(): string {
  if (ve("o shell")) return ve(/Reconectando…/) ? "o shell, reconectando" : "o shell";
  if (ve("Crie sua identidade")) return ve(/Reconectando…/) ? "o formulário, reconectando" : "o formulário";
  if (ve("O Uniduni não respondeu")) return "não respondeu";
  if (ve(/^Abrindo/)) return "abrindo";
  return "nada";
}

async function abre(): Promise<void> {
  const { Sincronizador } = await import("../Sincronizador");
  const { RootRoute } = await import("../../routes/RootRoute");
  const { MemoryRouter } = await import("react-router-dom");
  // O shell é carregado à parte: aqui, antes, para não contar como espera.
  await import("../../components/shell/AppShell");
  vi.useFakeTimers();
  render(<MemoryRouter><Sincronizador><RootRoute /></Sincronizador></MemoryRouter>);
  olha = setInterval(() => { if (telas.at(-1) !== tela()) telas.push(tela()); }, 5);
  await passa(10);
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  telas = [];
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  window.electron = {
    getEpoch: () => 1, on: () => undefined, off: () => undefined, requestAuthToken: async () => ({ ok: false }),
  };
});
afterEach(() => {
  clearInterval(olha);
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.electron;
});

describe("a troca de conta: o aviso do reinício, a porta, e só depois o núcleo aberto", () => {
  it("quem já tem conta não vê “Crie sua identidade” nem por um instante", async () => {
    await abre();
    reiniciou(2);
    await passa(50);
    const n = new Nucleo(2, ANA);
    entrega(n);
    await passa(3_000);
    n.abre();
    await passa(200);
    expect(telas).toEqual(["abrindo", "o shell"]);
    expect(n.perdidos).toEqual([]);
    // Uma leitura só: o `hello` não chama duas.
    expect(n.pedidos.filter((c) => c === "core.status")).toHaveLength(1);
  });

  it("numa conta nova, o formulário só aparece quando há quem crie a identidade", async () => {
    await abre();
    reiniciou(2);
    await passa(50);
    const n = new Nucleo(2, null);
    entrega(n);
    await passa(3_000);
    expect(tela()).toBe("abrindo");
    n.abre();
    await passa(50);
    fireEvent.change(screen.getByLabelText("Nome de exibição"), { target: { value: "Bia" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar identidade" }));
    await passa(200);
    expect(telas).toEqual(["abrindo", "o formulário", "o shell"]);
    expect(n.conta?.displayName).toBe("Bia");
    expect(n.perdidos).toEqual([]);
  });
});

describe("a abertura que não corre bem", () => {
  it("o núcleo que cai ao ser lido pela primeira vez: continua abrindo, sem dizer que falhou", async () => {
    await abre();
    const n = new Nucleo(1, ANA);
    n.demoraMs = Infinity;
    entrega(n);
    n.abre();
    await passa(500);
    expect(n.pedidos).toEqual(["core.status"]);
    reiniciou(2);
    await passa(4_000);
    const outro = new Nucleo(2, ANA);
    entrega(outro);
    await passa(300);
    outro.abre();
    await passa(200);
    expect(telas).toEqual(["abrindo", "o shell"]);
    expect(outro.topicos).toContain("messages.appended");
  });

  it("o núcleo que cai ao ser lido pela primeira vez, e não volta: depois de um minuto a tela diz", async () => {
    await abre();
    const n = new Nucleo(1, ANA);
    n.demoraMs = Infinity;
    entrega(n);
    n.abre();
    await passa(500);
    reiniciou(2);
    await passa(59_000);
    expect(tela()).toBe("abrindo");
    await passa(2_000);
    expect(tela()).toBe("não respondeu");
  });

  it("um computador lento: diz que não respondeu, e abre sozinho quando o núcleo acaba de abrir", async () => {
    const toca = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    await abre();
    const n = new Nucleo(1, ANA);
    // O que já estava por ler é contado assim que alguém ouve, e não é notícia.
    const porLer = (unreadCount: number) => ({ communityId: "c1", channelId: "ch1", unreadCount, pendingMentions: 0 });
    n.aoAssinar = (topico) => { if (topico === "unread.changed") n.emite(topico, porLer(3)); };
    entrega(n);
    await passa(45_000);
    expect(tela()).toBe("não respondeu");
    n.abre();
    await passa(200);
    expect(telas).toEqual(["abrindo", "não respondeu", "abrindo", "o shell"]);
    // E a tela ouve o que muda: sem as assinaturas ela ficaria parada no que leu.
    expect(n.topicos).toContain("messages.appended");
    expect(n.perdidos).toEqual([]);
    expect(toca).not.toHaveBeenCalled();
    n.emite("unread.changed", porLer(4), 2);
    await passa(50);
    expect(toca).toHaveBeenCalledTimes(1);
  });

  it("“Tentar de novo” antes da primeira leitura volta a abrir, e espera pelo núcleo", async () => {
    await abre();
    const n = new Nucleo(1, ANA);
    entrega(n);
    await passa(31_000);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await passa(1_000);
    expect(tela()).toBe("abrindo");
    n.abre();
    await passa(200);
    expect(telas).toEqual(["abrindo", "não respondeu", "abrindo", "o shell"]);
    expect(n.topicos.filter((t) => t === "messages.appended")).toHaveLength(1);
    expect(n.perdidos).toEqual([]);
  });

  it("o núcleo que cai ao abrir e não volta: depois de um minuto a tela diz", async () => {
    await abre();
    reiniciou(2);
    await passa(29_000);
    expect(tela()).toBe("abrindo");
    await passa(35_000);
    expect(tela()).toBe("não respondeu");
  });
});

describe("depois da primeira leitura", () => {
  async function aberta(conta: typeof ANA | null): Promise<Nucleo> {
    await abre();
    const n = new Nucleo(1, conta);
    entrega(n);
    n.abre();
    await passa(200);
    return n;
  }

  it("a queda deixa a tela de pé, reconectando, e volta sozinha", async () => {
    await aberta(ANA);
    reiniciou(2);
    await passa(1_000);
    const n = new Nucleo(2, ANA);
    entrega(n);
    await passa(300);
    expect(tela()).toBe("o shell, reconectando");
    n.abre();
    await passa(200);
    expect(telas).toEqual(["abrindo", "o shell", "o shell, reconectando", "o shell"]);
    expect(n.topicos).toContain("messages.appended");
    expect(n.perdidos).toEqual([]);
  });

  it("o núcleo que volta no fim do prazo, e demora a responder, não faz a tela desistir", async () => {
    await aberta(ANA);
    reiniciou(2);
    await passa(59_000);
    const n = new Nucleo(2, ANA);
    n.demoraMs = 1_500;
    entrega(n);
    n.abre();
    await passa(2_000);
    expect(tela()).toBe("o shell, reconectando");
    await passa(4_000);
    expect(telas).toEqual(["abrindo", "o shell", "o shell, reconectando", "o shell"]);
  });

  it("quem criava a identidade na hora da queda lê o motivo na hora, e o segundo clique vale", async () => {
    await aberta(null);
    fireEvent.change(screen.getByLabelText("Nome de exibição"), { target: { value: "Bia" } });
    reiniciou(2);
    await passa(50);
    const n = new Nucleo(2, null);
    entrega(n);
    await passa(50);
    fireEvent.click(screen.getByRole("button", { name: "Criar identidade" }));
    await passa(20);
    expect(screen.getByRole("alert").textContent).toBe("O Uniduni ainda está se reconectando. Tente de novo em instantes.");
    n.abre();
    await passa(200);
    fireEvent.click(screen.getByRole("button", { name: "Criar identidade" }));
    await passa(200);
    expect(tela()).toBe("o shell");
    expect(n.conta?.displayName).toBe("Bia");
    expect(n.perdidos).toEqual([]);
  });

  it("o núcleo que não volta em um minuto: a tela diz, e “Tentar de novo” espera por ele", async () => {
    await aberta(ANA);
    reiniciou(2);
    await passa(61_000);
    expect(tela()).toBe("não respondeu");
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await passa(100);
    expect(tela()).toBe("o shell, reconectando");
    const n = new Nucleo(2, ANA);
    entrega(n);
    n.abre();
    await passa(200);
    expect(tela()).toBe("o shell");
  });
});
