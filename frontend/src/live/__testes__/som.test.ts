/**
 * O som que sai deste computador numa chamada (§17.2, §17.4): o microfone, o Modo Música, os dois mudos e o volume de cada
 * um. O misturador é de mentira, mas a conta é a de verdade: o que chega à saída, vindo de onde e com que volume.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { motivoDoErroDeMicrofone, Som } from "../som";
import { Fluxo, passa, Trilha } from "../../testes/ligacaoDeMentira";

class No {
  readonly entram = new Set<No>();
  readonly gain = { value: 1 };
  fftSize = 2_048;
  /** Uma onda quadrada desta altura, no trecho em que está. */
  altura = 0;
  readonly fonte: Trilha | null;
  readonly #semSaida: boolean;
  constructor(fonte: Trilha | null = null, semSaida = false) {
    this.fonte = fonte;
    this.#semSaida = semSaida;
  }
  connect(para: No): No {
    if (this.#semSaida) throw Object.assign(new Error("um destino não tem saída"), { name: "IndexSizeError" });
    para.entram.add(this);
    return para;
  }
  disconnect(para?: No): void {
    if (para) { para.entram.delete(this); return; }
    for (const c of contextos) for (const n of c.nos) n.entram.delete(this);
  }
  getByteTimeDomainData(a: Uint8Array): void {
    a.fill(128);
    if (this.chegam().length > 0) for (let i = 1_000; i < 1_512; i++) a[i] = 128 + (i % 2 === 0 ? 1 : -1) * this.altura * 128;
  }
  /** O que se ouve aqui agora: de onde vem, e com que volume. */
  chegam(volume = 1): Array<[string, number]> {
    const v = volume * this.gain.value;
    const { fonte } = this;
    const daqui: Array<[string, number]> = fonte !== null && fonte.enabled && fonte.readyState === "live" ? [[fonte.label, v]] : [];
    return [...daqui, ...[...this.entram].flatMap((n) => n.chegam(v))];
  }
}

let contextos: Contexto[] = [];
class Contexto {
  readonly nos: No[] = [];
  readonly opcoes: AudioContextOptions | undefined;
  state = "suspended";
  fechado = false;
  onstatechange: (() => void) | null = null;
  readonly saida = new Trilha("audio", "saída");
  constructor(opcoes?: AudioContextOptions) {
    this.opcoes = opcoes;
    contextos.push(this);
  }
  resume = vi.fn(async () => {
    this.state = "running";
    this.onstatechange?.();
  });
  #no(n: No): No {
    this.nos.push(n);
    return n;
  }
  createGain = (): No => this.#no(new No());
  readonly sampleRate = 8000;
  createBuffer = (_canais: number, n: number) => ({ getChannelData: () => new Float32Array(n) });
  createConvolver = () => this.#no(new No());
  createAnalyser = (): No => this.#no(new No());
  createMediaStreamSource = (s: Fluxo): No => {
    const [t] = s.getTracks().filter((x) => x.kind === "audio");
    if (t === undefined) throw Object.assign(new Error("sem som"), { name: "InvalidStateError" });
    return this.#no(new No(t));
  };
  createMediaStreamDestination = (): No & { stream: Fluxo } =>
    Object.assign(this.#no(new No(null, true)), { stream: new Fluxo([this.saida]) }) as No & { stream: Fluxo };
  async close(): Promise<void> {
    this.fechado = true;
  }
}

const mic = (nome = "microfone"): Trilha => new Trilha("audio", nome);
const fluxo = (...t: Trilha[]): MediaStream => new Fluxo(t) as unknown as MediaStream;

function montar(semMisturador = false) {
  const capturar = vi.fn<() => Promise<MediaStream>>();
  const trocas: Array<string | null> = [];
  const perdas: string[] = [];
  const som = new Som({
    capturar,
    aoTrocar: (t) => trocas.push(t?.label ?? null),
    aoPerder: (m) => perdas.push(m),
    ...(semMisturador ? { contexto: () => null } : { contexto: () => new Contexto() as unknown as AudioContext }),
  });
  /** O que os outros ouvem deste computador agora. */
  const sai = (): Array<[string, number]> => {
    const t = som.trilha as unknown as Trilha | null;
    if (t === null || !t.enabled) return [];
    const ctx = contextos.at(-1);
    if (ctx === undefined || t !== ctx.saida) return t.readyState === "live" ? [[t.label, 1]] : [];
    return ctx.nos.find((n) => "stream" in n)?.chegam() ?? [];
  };
  return { som, capturar, trocas, perdas, sai };
}
async function aberto(semMisturador = false) {
  const m = montar(semMisturador);
  const microfone = mic();
  m.capturar.mockResolvedValueOnce(fluxo(microfone));
  expect(await m.som.abre()).toBeNull();
  return { ...m, microfone };
}

beforeEach(() => {
  contextos = [];
  vi.useFakeTimers();
  vi.stubGlobal("MediaStream", Fluxo);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a saída", () => {
  it("soma só o reverb escolhido e corta as reflexões assim que o microfone fecha", async () => {
    const { som, sai } = await aberto();
    som.reverb({ ligado: true, alvo: "voz", intensidade: 25 });
    expect(sai()).toEqual([["microfone", 1]]);
    som.toca(fluxo(mic("música")));
    expect(sai()).toEqual([["microfone", 1], ["música", 1], ["microfone", 0.25]]);
    som.reverb({ ligado: true, alvo: "musica", intensidade: 50 });
    expect(sai()).toEqual([["microfone", 1], ["música", 1], ["música", 0.5]]);
    som.reverb({ ligado: true, alvo: "ambas", intensidade: 50 });
    expect(sai()).toEqual([["microfone", 1], ["música", 1], ["microfone", 0.5], ["música", 0.5]]);
    som.mudo(true);
    expect(sai()).toEqual([["música", 1], ["música", 0.5]]);
    som.imposto(true);
    expect(sai()).toEqual([]);
    som.semMusica();
    som.imposto(false);
    som.mudo(false);
    expect(sai()).toEqual([["microfone", 1]]);
  });
  it("é uma trilha só do começo ao fim: trocar de microfone e pôr música não mexem nas ligações", async () => {
    const { som, capturar, trocas, sai } = await aberto();
    const saida = som.trilha;
    expect(sai()).toEqual([["microfone", 1]]);
    capturar.mockResolvedValueOnce(fluxo(mic("fone")));
    await som.troca();
    expect(sai()).toEqual([["fone", 1]]);
    expect(som.toca(fluxo(mic("música")))).toBe(true);
    expect(sai()).toEqual([["fone", 1], ["música", 1]]);
    som.semMusica();
    expect(sai()).toEqual([["fone", 1]]);
    expect([som.trilha === saida, trocas]).toEqual([true, ["saída"]]);
  });

  it("já vale enquanto o sistema pergunta pelo microfone, para a ligação não esperar por ele", async () => {
    const { som, capturar, trocas, sai } = montar();
    let deixa: (s: MediaStream) => void = () => undefined;
    capturar.mockReturnValueOnce(new Promise((r) => (deixa = r)));
    const fim = som.abre();
    expect([trocas, sai(), som.audivel]).toEqual([["saída"], [], false]);
    deixa(fluxo(mic()));
    await fim;
    expect([trocas, sai(), som.audivel]).toEqual([["saída"], [["microfone", 1]], true]);
  });

  it("some quando não há nada a dizer, e volta com a voz ou com a música", async () => {
    const { som, trocas, sai } = await aberto();
    som.mudo(true);
    expect([som.trilha, sai()]).toEqual([null, []]);
    som.toca(fluxo(mic("música")));
    expect(sai()).toEqual([["música", 1]]);
    som.semMusica();
    expect(som.trilha).toBeNull();
    som.mudo(false);
    expect([trocas, sai()]).toEqual([["saída", null, "saída", null, "saída"], [["microfone", 1]]]);
  });

  it("só a música é reforçada, sem trocar a trilha nem deixar a voz marcada como música", async () => {
    const { som, sai } = await aberto();
    const trilha = som.trilha!;
    som.toca(fluxo(mic("música")));
    expect(trilha.contentHint).toBe("music");
    som.volumeDaMusica(2.4);
    expect(sai()).toEqual([["microfone", 1], ["música", 2.4]]);
    som.volumeDaMusica(5);
    expect(sai()).toEqual([["microfone", 1], ["música", 3]]);
    som.semMusica();
    expect(som.trilha).toBe(trilha);
    expect(trilha.contentHint).toBe("");
  });

  it("os volumes são de cada um e valem para a próxima chamada também", async () => {
    const { som, capturar, sai } = await aberto();
    som.toca(fluxo(mic("música")));
    som.volume(0.6);
    som.volumeDaMusica(0.25);
    expect(sai()).toEqual([["microfone", 0.6], ["música", 0.25]]);
    som.volume(7);
    som.volumeDaMusica(-1);
    expect(sai()).toEqual([["microfone", 1], ["música", 0]]);
    som.volume(0.5);
    som.volumeDaMusica(0.75);
    som.fecha();
    capturar.mockResolvedValueOnce(fluxo(mic()));
    await som.abre();
    som.toca(fluxo(mic("música")));
    expect(sai()).toEqual([["microfone", 0.5], ["música", 0.75]]);
  });

  it("a gravação leva o mesmo que os outros ouvem, com os silêncios", async () => {
    const { som } = montar();
    expect(som.stream).toBeNull();
    const m = await aberto();
    const { stream } = m.som;
    expect((stream as unknown as Fluxo).getTracks()).toEqual([contextos.at(-1)!.saida]);
    m.som.mudo(true);
    expect(m.som.stream).toBe(stream);
  });
});

describe("os dois mudos", () => {
  it("o da pessoa fecha o microfone, e a música segue", async () => {
    const { som, microfone, sai } = await aberto();
    som.toca(fluxo(mic("música")));
    som.mudo(true);
    expect([microfone.enabled, sai(), som.audivel]).toEqual([false, [["música", 1]], false]);
    som.mudo(false);
    expect([microfone.enabled, sai(), som.audivel]).toEqual([true, [["microfone", 1], ["música", 1]], true]);
  });

  it("o imposto fecha tudo, e abrir o próprio microfone não o vence", async () => {
    const { som, sai } = await aberto();
    som.toca(fluxo(mic("música")));
    som.imposto(true);
    expect([som.trilha, sai(), som.audivel]).toEqual([null, [], false]);
    som.mudo(true);
    som.mudo(false);
    som.semMusica();
    expect([som.trilha, sai(), som.audivel, contextos[0]!.saida.enabled]).toEqual([null, [], false, false]);
    som.imposto(false);
    expect([sai(), som.audivel]).toEqual([[["microfone", 1]], true]);
  });

  it("quem está calada continua se vendo falar no medidor quando o mudo é imposto, e não quando é dela", async () => {
    const { som } = await aberto();
    contextos[0]!.nos.find((n) => n.fftSize === 8_192)!.altura = 0.5;
    som.imposto(true);
    expect(som.nivel()).toBeCloseTo(0.5, 1);
    som.imposto(false);
    som.mudo(true);
    expect(som.nivel()).toBe(0);
  });

  it.each(["abrir", "trocar"])("ao %s calada, o microfone já entra fechado", async (como) => {
    const { som, capturar } = como === "abrir" ? montar() : await aberto();
    som.mudo(true);
    const novo = mic("novo");
    // O que ele diria no instante em que entra no misturador.
    const entrou: boolean[] = [];
    capturar.mockImplementationOnce(async () => {
      const ctx = contextos.at(-1)!;
      const { createMediaStreamSource } = ctx;
      ctx.createMediaStreamSource = (s) => {
        entrou.push(novo.enabled);
        return createMediaStreamSource(s);
      };
      return fluxo(novo);
    });
    if (como === "abrir") await som.abre();
    else await som.troca();
    expect([entrou, novo.enabled]).toEqual([[false], false]);
  });

  it("vale o mudo da hora em que o microfone abre, e não o do clique", async () => {
    const { som, capturar, sai } = montar();
    let deixa: (s: MediaStream) => void = () => undefined;
    capturar.mockReturnValueOnce(new Promise((r) => (deixa = r)));
    const fim = som.abre();
    som.mudo(true);
    deixa(fluxo(mic()));
    await fim;
    expect([som.trilha, sai()]).toEqual([null, []]);
  });

  it("a chamada seguinte não herda o que foi imposto, e herda o mudo da pessoa", async () => {
    const { som, capturar, sai } = await aberto();
    som.imposto(true);
    som.fecha();
    capturar.mockResolvedValueOnce(fluxo(mic()));
    await som.abre();
    expect(sai()).toEqual([["microfone", 1]]);
    som.mudo(true);
    som.fecha();
    capturar.mockResolvedValueOnce(fluxo(mic()));
    await som.abre();
    expect(sai()).toEqual([]);
  });
});

describe("o microfone", () => {
  it.each([
    ["NotAllowedError", "O sistema não autorizou o acesso ao microfone."],
    ["SecurityError", "O sistema não autorizou o acesso ao microfone."],
    ["NotFoundError", "Não há microfone ligado a este computador."],
    ["OverconstrainedError", "O microfone escolhido não está mais disponível."],
    ["NotReadableError", "O microfone está em uso por outro aplicativo."],
    ["AbortError", "O microfone está em uso por outro aplicativo."],
    ["TypeError", "Não foi possível ligar o microfone."],
  ])("%s é dito em palavras de gente, e a pessoa fica ouvindo", async (name, motivo) => {
    const { som, capturar, trocas } = montar();
    capturar.mockRejectedValueOnce(Object.assign(new Error("x"), { name }));
    expect(await som.abre()).toBe(motivo);
    expect([som.trilha, som.microfone, som.nivel(), trocas]).toEqual([null, null, null, ["saída", null]]);
    expect(motivoDoErroDeMicrofone(null)).toBe("Não foi possível ligar o microfone.");
  });

  it("trocar fecha o de antes; o novo que não abre deixa o de antes, e quem pediu fica sabendo", async () => {
    const { som, capturar, microfone, sai } = await aberto();
    const novo = mic("novo");
    capturar.mockResolvedValueOnce(fluxo(novo));
    await som.troca();
    expect([microfone.readyState, som.microfone]).toEqual(["ended", novo.getSettings()]);
    capturar.mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotReadableError" }));
    await expect(som.troca()).rejects.toMatchObject({ name: "NotReadableError" });
    expect([novo.readyState, sai()]).toEqual(["live", [["novo", 1]]]);
  });

  it("de dois pedidos seguidos vale o último, na ordem em que cada um abrir", async () => {
    const { som, capturar, sai } = await aberto();
    const [lento, rapido] = [mic("lento"), mic("rápido")];
    capturar.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r(fluxo(lento)), 500)));
    capturar.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r(fluxo(rapido)), 100)));
    void som.troca();
    void som.troca();
    await passa(1_000);
    expect([sai(), lento.readyState, rapido.readyState]).toEqual([[["rápido", 1]], "ended", "live"]);
  });

  it("o erro de um pedido já trocado por outro não vira aviso", async () => {
    const { som, capturar, sai } = montar();
    let falha: (e: Error) => void = () => undefined;
    capturar.mockReturnValueOnce(new Promise((_r, rejeita) => (falha = rejeita)));
    const abre = som.abre();
    capturar.mockResolvedValueOnce(fluxo(mic("escolhido")));
    await som.troca();
    falha(Object.assign(new Error("x"), { name: "NotFoundError" }));
    expect(await abre).toBeNull();
    expect(sai()).toEqual([["escolhido", 1]]);
  });

  it("o que cai sozinho é contado, a música segue, e fechar por vontade própria não é cair", async () => {
    const { som, capturar, microfone, perdas, sai } = await aberto();
    som.toca(fluxo(mic("música")));
    microfone.acaba();
    expect([perdas, som.microfone, som.audivel, sai()]).toEqual([["O microfone foi desconectado."], null, false, [["música", 1]]]);
    const [a, b] = [mic("a"), mic("b")];
    capturar.mockResolvedValueOnce(fluxo(a)).mockResolvedValueOnce(fluxo(b));
    await som.troca();
    await som.troca();
    a.onended?.();
    som.fecha();
    b.onended?.();
    expect(perdas.length).toBe(1);
  });

  it("no fim da chamada nada fica aberto, nem o que ainda vinha", async () => {
    const { som, capturar, microfone } = await aberto();
    const musica = mic("música");
    som.toca(fluxo(musica));
    const tarde = mic("tarde");
    capturar.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r(fluxo(tarde)), 100)));
    void som.troca();
    som.fecha();
    await passa(200);
    expect([microfone, musica, tarde].map((t) => t.readyState)).toEqual(["ended", "ended", "ended"]);
    expect([som.trilha, som.stream, som.microfone, contextos[0]!.fechado]).toEqual([null, null, null, true]);
  });
});

describe("a música", () => {
  it("trocar de microfone não a para, e outra fonte para a anterior", async () => {
    const { som, capturar, sai } = await aberto();
    const [uma, outra] = [mic("uma"), mic("outra")];
    const dela = fluxo(uma);
    som.toca(dela);
    capturar.mockResolvedValueOnce(fluxo(mic("novo")));
    await som.troca();
    expect(sai()).toEqual([["novo", 1], ["uma", 1]]);
    // A mesma captura outra vez, que é a que ainda serve.
    expect([som.toca(dela), uma.readyState]).toEqual([true, "live"]);
    som.toca(fluxo(outra));
    expect([uma.readyState, sai()]).toEqual(["ended", [["novo", 1], ["outra", 1]]]);
    som.semMusica();
    expect(outra.readyState).toBe("ended");
  });

  it("toca até sem microfone, e uma captura sem som não é música", async () => {
    const { som, capturar, sai } = montar();
    capturar.mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotFoundError" }));
    await som.abre();
    expect(som.toca(fluxo(new Trilha("video", "só imagem")))).toBe(false);
    expect(som.trilha).toBeNull();
    expect(som.toca(fluxo(mic("música")))).toBe(true);
    expect([sai(), som.nivel()]).toEqual([[["música", 1]], null]);
  });

  it("não entra no medidor: só a voz acende o anel de quem fala", async () => {
    const { som } = await aberto();
    contextos[0]!.nos.find((n) => n.fftSize === 8_192)!.altura = 0.5;
    som.toca(fluxo(mic("música")));
    expect(som.nivel()).toBeCloseTo(0.5, 1);
    som.mudo(true);
    expect(som.nivel()).toBe(0);
  });
});

describe("o misturador", () => {
  it("é retomado se nasce suspenso, e quando o sistema o suspende", async () => {
    await aberto();
    const [ctx] = contextos as [Contexto];
    expect([ctx.resume.mock.calls.length, ctx.state]).toEqual([1, "running"]);
    ctx.state = "suspended";
    ctx.onstatechange?.();
    expect([ctx.resume.mock.calls.length, ctx.state]).toEqual([2, "running"]);
  });

  it("roda na taxa da voz, e não na da placa de som", async () => {
    vi.stubGlobal("AudioContext", Contexto);
    const som = new Som({ capturar: async () => fluxo(mic()), aoTrocar: () => undefined, aoPerder: () => undefined });
    await som.abre();
    expect(contextos[0]?.opcoes).toEqual({ sampleRate: 48_000 });
    vi.unstubAllGlobals();
  });

  it("sem ele sai o microfone como ele vem, os mudos valem do mesmo jeito, e não há música", async () => {
    const { som, capturar, microfone, trocas, sai } = await aberto(true);
    expect([sai(), som.nivel()]).toEqual([[["microfone", 1]], null]);
    expect(som.toca(fluxo(mic("música")))).toBe(false);
    som.imposto(true);
    som.mudo(true);
    som.mudo(false);
    expect([som.trilha, microfone.enabled]).toEqual([null, false]);
    som.imposto(false);
    expect([sai(), microfone.enabled]).toEqual([[["microfone", 1]], true]);
    // Aqui a trilha é a do próprio microfone: trocá-lo troca a das ligações.
    capturar.mockResolvedValueOnce(fluxo(mic("novo")));
    await som.troca();
    expect(trocas.at(-1)).toBe("novo");
  });

  it("um que o sistema recusa não derruba a chamada", async () => {
    const som = new Som({
      capturar: async () => fluxo(mic()),
      aoTrocar: () => undefined,
      aoPerder: () => undefined,
      contexto: () => {
        throw new Error("sem dispositivo de áudio");
      },
    });
    expect(await som.abre()).toBeNull();
    expect((som.trilha as unknown as Trilha).label).toBe("microfone");
  });
});
