/**
 * A minha tela (§17.5): a ordem entre a permissão e a captura, a quem ela vai e o que acontece quando se para no meio. O
 * caminho dela até cada pessoa é da ligação (`par.test.ts`); a captura e o núcleo daqui são de mentira.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SHARE_QUALITY_KBPS, type ShareQualityDto } from "../../ipc/api";
import { EstrelaDeTela, nomeDaFonte, type FabricaDeCaptura, type PortaDeTela } from "../tela";

const BIA = "bb".repeat(32);
const CAIO = "cc".repeat(32);
const SEM_DECLARACAO = { sessionId: null, kind: "screen", sourceId: null, audio: false };

const trilha = (kind: "video" | "audio" = "video", label = "Tela inteira", ajustes: MediaTrackSettings = {}) => ({
  kind, label, stop: vi.fn(), onended: null as null | (() => void),
  getSettings: () => ajustes,
  applyConstraints: vi.fn(async (_c: MediaTrackConstraints) => undefined),
});
type Trilha = ReturnType<typeof trilha>;
const fluxo = (...ts: Trilha[]) =>
  ({
    getTracks: () => ts,
    getVideoTracks: () => ts.filter((t) => t.kind === "video"),
    getAudioTracks: () => ts.filter((t) => t.kind === "audio"),
  }) as unknown as MediaStream;

function montar() {
  const ordem: string[] = [];
  /** Os envios de cada pessoa, na ordem em que nasceram. */
  const envios: Array<{ par: string; trilha: unknown; envio: ReturnType<typeof envio> }> = [];
  const naChamada = new Set([BIA, CAIO]);
  const pelaAjuda = new Set<string>();
  const envio = () => ({
    vivo: true,
    definirBitrateKbps: vi.fn(async (_kbps: number) => undefined),
    estatisticas: vi.fn<() => Promise<{ rttMs: number; lossPct: number } | null>>(async () => ({ rttMs: 42, lossPct: 5 })),
    encerrar: vi.fn(async () => undefined),
  });
  let sessoes = 0;
  const porta = {
    start: vi.fn<PortaDeTela["start"]>(async () => {
      ordem.push("pede");
      return { sessionId: `s${++sessoes}` };
    }),
    stop: vi.fn<PortaDeTela["stop"]>(async () => {
      ordem.push("acaba");
    }),
    join: vi.fn<PortaDeTela["join"]>(async () => ({ presenterKey: BIA })),
    leave: vi.fn<PortaDeTela["leave"]>(async () => undefined),
    setQuality: vi.fn<PortaDeTela["setQuality"]>(async () => undefined),
    report: vi.fn<PortaDeTela["report"]>(async () => undefined),
  };
  const captura = {
    declararSessao: vi.fn<FabricaDeCaptura["declararSessao"]>(async (a) => {
      ordem.push(a.sessionId === null ? "desdeclara" : "declara");
    }),
    capturar: vi.fn<FabricaDeCaptura["capturar"]>(async () => {
      ordem.push("captura");
      return fluxo(trilha());
    }),
  };
  const eventos = {
    aoFalhar: vi.fn((motivo: string) => void ordem.push(`diz: ${motivo}`)),
    aoEncerrarNaFonte: vi.fn(),
    aoMudarSemCaminho: vi.fn(),
  };
  const estrela = new EstrelaDeTela(
    porta,
    {
      enviarTrilha: (par, t) => {
        if (!naChamada.has(par)) return null;
        const e = envio();
        envios.push({ par, trilha: t, envio: e });
        return e;
      },
      viaAjuda: (par) => pelaAjuda.has(par),
    },
    captura,
    eventos,
  );
  /** O núcleo diz quem quer ver, e como. */
  const querem = (quem: Record<string, ShareQualityDto>, sessionId = estrela.sessionId ?? "") =>
    estrela.aplicarSaude(sessionId, Object.entries(quem).map(([key, quality]) => ({ key, quality, rttMs: 0, lossPct: 0 })));
  const de = (par: string) => envios.filter((e) => e.par === par);
  return { estrela, porta, captura, eventos, ordem, envios, naChamada, pelaAjuda, querem, de };
}
type Mundo = ReturnType<typeof montar>;
const apresenta = (m: Mundo, a: object = {}) => m.estrela.apresentar({ channelId: "ch", ...a });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => vi.useRealTimers());

describe("começar", () => {
  it("primeiro a permissão, depois a declaração, e só então a captura", async () => {
    const m = montar();
    await apresenta(m, { quality: "high", kind: "window", sourceId: "janela-7", audio: true });
    expect(m.ordem).toEqual(["pede", "declara", "captura"]);
    expect(m.porta.start).toHaveBeenCalledExactlyOnceWith({ channelId: "ch", quality: "high" });
    expect(m.captura.declararSessao).toHaveBeenCalledExactlyOnceWith({ sessionId: "s1", kind: "window", sourceId: "janela-7", audio: true });
    expect(m.captura.capturar).toHaveBeenCalledExactlyOnceWith({ kind: "window", audio: true });
  });

  it("sem escolha nenhuma, é a tela inteira, sem som e na qualidade do meio", async () => {
    const m = montar();
    await apresenta(m);
    expect(m.porta.start).toHaveBeenCalledWith({ channelId: "ch", quality: "balanced" });
    expect(m.captura.declararSessao).toHaveBeenCalledWith({ ...SEM_DECLARACAO, sessionId: "s1" });
  });

  it("a recusa do núcleo não chega à captura, nem impede de tentar de novo", async () => {
    const m = montar();
    m.porta.start.mockRejectedValueOnce(new Error("não"));
    await expect(apresenta(m)).rejects.toThrow("não");
    expect(m.captura.capturar).not.toHaveBeenCalled();
    await apresenta(m);
    expect(m.estrela.sessionId).toBe("s1");
  });

  it.each([
    ["que falha", async () => Promise.reject(new Error("x"))],
    ["sem imagem", async () => fluxo(trilha("audio"))],
  ])("a captura %s diz o motivo antes de a sessão acabar, e não deixa nada para trás", async (_o, capturar) => {
    const m = montar();
    m.captura.capturar.mockImplementationOnce(capturar);
    await expect(apresenta(m)).rejects.toThrow();
    // Depois de acabar, o cartão em que o motivo apareceria já não está na tela.
    expect(m.ordem).toEqual(["pede", "declara", "diz: Não foi possível iniciar a transmissão de tela.", "desdeclara", "acaba"]);
    expect(m.captura.declararSessao).toHaveBeenLastCalledWith(SEM_DECLARACAO);
    expect(m.estrela).toMatchObject({ sessionId: null, stream: null, comAudio: false });
  });

  it("fechar a caixa do sistema é desistência: acaba sem dizer nada", async () => {
    const m = montar();
    m.captura.capturar.mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotAllowedError" }));
    await expect(apresenta(m)).rejects.toThrow();
    expect(m.ordem).toEqual(["pede", "declara", "desdeclara", "acaba"]);
  });
});

describe("a quem ela vai", () => {
  it("a cada um que pediu, a imagem e o som, cada um com o seu teto de banda", async () => {
    const m = montar();
    const [imagem, som] = [trilha(), trilha("audio")];
    m.captura.capturar.mockResolvedValueOnce(fluxo(imagem, som));
    await apresenta(m, { audio: true });
    m.querem({ [BIA.toUpperCase()]: "low", [CAIO]: "high" });
    expect(m.de(BIA).map((e) => e.trilha)).toEqual([imagem, som]);
    expect(m.de(CAIO).map((e) => e.trilha)).toEqual([imagem, som]);
    expect(m.de(BIA)[0]!.envio.definirBitrateKbps).toHaveBeenCalledExactlyOnceWith(SHARE_QUALITY_KBPS.low);
    expect(m.de(CAIO)[0]!.envio.definirBitrateKbps).toHaveBeenCalledExactlyOnceWith(SHARE_QUALITY_KBPS.high);
    expect(m.de(BIA)[1]!.envio.definirBitrateKbps).not.toHaveBeenCalled();
    expect(m.estrela).toMatchObject({ comAudio: true, espectadores: [BIA, CAIO] });
  });

  it("pedir som não é tê-lo: a captura muda vai só com a imagem", async () => {
    const m = montar();
    await apresenta(m, { audio: true });
    m.querem({ [BIA]: "balanced" });
    expect(m.de(BIA)).toHaveLength(1);
    expect(m.estrela.comAudio).toBe(false);
  });

  it("a lista chega a cada dois segundos, e só se mexe no que mudou", async () => {
    const m = montar();
    await apresenta(m);
    m.querem({ [BIA]: "balanced", [CAIO]: "balanced" });
    m.querem({ [BIA]: "balanced", [CAIO]: "balanced" });
    m.querem({ [BIA]: "low", [CAIO]: "balanced" });
    expect(m.envios).toHaveLength(2);
    expect(m.de(BIA)[0]!.envio.definirBitrateKbps.mock.calls).toEqual([[SHARE_QUALITY_KBPS.balanced], [SHARE_QUALITY_KBPS.low]]);
    expect(m.de(CAIO)[0]!.envio.definirBitrateKbps).toHaveBeenCalledOnce();
    m.querem({ [CAIO]: "balanced" });
    expect(m.de(BIA)[0]!.envio.encerrar).toHaveBeenCalledOnce();
    expect(m.de(CAIO)[0]!.envio.encerrar).not.toHaveBeenCalled();
    expect(m.estrela.espectadores).toEqual([CAIO]);
  });

  it("quem pediu com a caixa do sistema ainda aberta a recebe assim que ela abre", async () => {
    const m = montar();
    m.captura.capturar.mockImplementationOnce(async () => {
      m.querem({ [BIA]: "balanced" });
      expect(m.envios).toEqual([]);
      return fluxo(trilha());
    });
    await apresenta(m);
    expect(m.estrela.espectadores).toEqual([BIA]);
  });

  it("quem saiu da chamada e voltou é servido pela ligação nova; quem ainda não chegou, na próxima lista", async () => {
    const m = montar();
    m.naChamada.delete(CAIO);
    await apresenta(m);
    m.querem({ [BIA]: "balanced", [CAIO]: "balanced" });
    expect(m.estrela.espectadores).toEqual([BIA]);
    m.de(BIA)[0]!.envio.vivo = false;
    m.naChamada.add(CAIO);
    m.querem({ [BIA]: "balanced", [CAIO]: "balanced" });
    expect(m.de(BIA)).toHaveLength(2);
    expect(m.de(BIA)[1]!.envio.definirBitrateKbps).toHaveBeenCalledExactlyOnceWith(SHARE_QUALITY_KBPS.balanced);
    expect(m.estrela.espectadores).toEqual([BIA, CAIO]);
  });

  it("a lista de outra transmissão não é desta", async () => {
    const m = montar();
    await apresenta(m);
    m.querem({ [BIA]: "balanced" }, "de-outra");
    expect(m.envios).toEqual([]);
  });

  it("quem não a recebe, por passar pela ajuda de alguém, é contado quando muda, e não a cada volta", async () => {
    const m = montar();
    m.pelaAjuda.add(BIA);
    await apresenta(m);
    m.querem({ [BIA]: "balanced", [CAIO]: "balanced" });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(m.eventos.aoMudarSemCaminho.mock.calls).toEqual([[[BIA]]]);
    // O caminho passou a ser direto: quem nota é o relógio.
    m.pelaAjuda.clear();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(m.eventos.aoMudarSemCaminho.mock.calls).toEqual([[[BIA]], [[]]]);
    m.pelaAjuda.add(CAIO);
    m.querem({ [BIA]: "balanced", [CAIO]: "balanced" });
    m.querem({ [BIA]: "balanced" });
    expect(m.eventos.aoMudarSemCaminho.mock.calls.slice(2)).toEqual([[[CAIO]], [[]]]);
  });
});

describe("a rede de cada um", () => {
  it("é medida a cada dois segundos e contada ao núcleo; o que não se mediu não se inventa", async () => {
    const m = montar();
    await apresenta(m);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(m.porta.report).not.toHaveBeenCalled();
    m.querem({ [BIA]: "balanced", [CAIO]: "balanced" });
    m.de(CAIO)[0]!.envio.estatisticas.mockResolvedValue(null);
    m.porta.report.mockRejectedValueOnce(new Error("caiu"));
    await vi.advanceTimersByTimeAsync(4_000);
    const conta = { sessionId: "s1", samples: [{ viewerKey: BIA, rttMs: 42, lossPct: 5 }] };
    expect(m.porta.report.mock.calls).toEqual([[conta], [conta]]);
    m.de(BIA)[0]!.envio.estatisticas.mockRejectedValue(new Error("a ligação fechou"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(m.porta.report).toHaveBeenCalledTimes(2);
    expect(m.estrela.espectadores).toEqual([BIA, CAIO]);
  });
});

describe("parar", () => {
  it("solta a captura e os envios, desfaz a declaração e acaba a sessão; daí em diante nada mais se mede", async () => {
    const m = montar();
    const [imagem, som] = [trilha(), trilha("audio")];
    m.captura.capturar.mockResolvedValueOnce(fluxo(imagem, som));
    await apresenta(m, { audio: true });
    m.querem({ [BIA]: "balanced" });
    await m.estrela.parar();
    for (const t of [imagem, som]) expect(t.stop).toHaveBeenCalled();
    for (const { envio } of m.envios) expect(envio.encerrar).toHaveBeenCalledOnce();
    expect(m.captura.declararSessao).toHaveBeenLastCalledWith(SEM_DECLARACAO);
    expect(m.porta.stop).toHaveBeenCalledExactlyOnceWith({ sessionId: "s1" });
    expect(m.estrela).toMatchObject({ sessionId: null, stream: null, espectadores: [] });
    expect(vi.getTimerCount()).toBe(0);
    await m.estrela.parar();
    expect(m.porta.stop).toHaveBeenCalledOnce();
  });

  it("o botão do sistema avisa, e a que eu parei não", async () => {
    const m = montar();
    const imagem = trilha();
    m.captura.capturar.mockResolvedValueOnce(fluxo(imagem));
    await apresenta(m);
    imagem.onended?.();
    expect(m.eventos.aoEncerrarNaFonte).toHaveBeenCalledOnce();
    await m.estrela.parar();
    expect(imagem.onended).toBeNull();
  });

  it('"Tentar de novo" para e começa juntos, e a que fica no ar é a segunda', async () => {
    const m = montar();
    const [velha, nova] = [trilha(), trilha()];
    m.captura.capturar.mockResolvedValueOnce(fluxo(velha)).mockResolvedValueOnce(fluxo(nova));
    m.porta.stop.mockImplementation(() => new Promise((r) => setTimeout(r, 50)));
    await apresenta(m);
    const [parou, começou] = [m.estrela.parar(), apresenta(m)];
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([parou, começou]);
    expect(velha.stop).toHaveBeenCalled();
    expect(nova.stop).not.toHaveBeenCalled();
    expect(m.estrela.sessionId).toBe("s2");
    expect(m.captura.declararSessao.mock.lastCall?.[0].sessionId).toBe("s2");
  });

  it("a seguinte começa do zero: ninguém a recebe por ter pedido a anterior", async () => {
    const m = montar();
    m.pelaAjuda.add(BIA);
    await apresenta(m);
    m.querem({ [BIA]: "balanced" });
    await m.estrela.parar();
    await apresenta(m);
    expect(m.estrela.espectadores).toEqual([]);
    m.querem({ [BIA]: "balanced" });
    // Nem quem a apresenta deixa de saber, outra vez, de quem não a recebe.
    expect(m.eventos.aoMudarSemCaminho.mock.calls).toEqual([[[BIA]], [[BIA]]]);
  });

  it("enquanto o núcleo responde: a caixa do sistema nem abre", async () => {
    const m = montar();
    let responde!: (r: { sessionId: string }) => void;
    m.porta.start.mockImplementationOnce(() => new Promise((r) => { responde = r; }));
    const pedido = apresenta(m);
    await vi.advanceTimersByTimeAsync(0);
    const parada = m.estrela.parar();
    responde({ sessionId: "s1" });
    await expect(pedido).rejects.toMatchObject({ name: "AbortError" });
    await parada;
    expect(m.captura.capturar).not.toHaveBeenCalled();
    expect(m.porta.stop).toHaveBeenCalledExactlyOnceWith({ sessionId: "s1" });
    expect(m.eventos.aoFalhar).not.toHaveBeenCalled();
  });

  it.each(["escolhe", "fecha a caixa", "a captura quebra"])("com a caixa do sistema aberta: a pessoa %s, e nada fica no ar", async (como) => {
    const m = montar();
    let acaba!: () => void;
    const imagem = trilha();
    m.captura.capturar.mockImplementationOnce(
      () =>
        new Promise((escolheu, nao) => {
          acaba = () =>
            como === "escolhe" ? escolheu(fluxo(imagem)) : nao(Object.assign(new Error("x"), { name: como === "fecha a caixa" ? "NotAllowedError" : "Error" }));
        }),
    );
    const pedido = apresenta(m);
    await vi.advanceTimersByTimeAsync(0);
    const parada = m.estrela.parar();
    acaba();
    await expect(pedido).rejects.toThrow();
    await parada;
    if (como === "escolhe") expect(imagem.stop).toHaveBeenCalled();
    expect(m.estrela).toMatchObject({ sessionId: null, stream: null });
    expect(m.porta.stop).toHaveBeenCalledOnce();
    expect(m.eventos.aoFalhar).not.toHaveBeenCalled();
  });

  it("a que ainda esperava a vez nem é pedida", async () => {
    const m = montar();
    m.porta.stop.mockImplementation(() => new Promise((r) => setTimeout(r, 50)));
    await apresenta(m);
    void m.estrela.parar();
    const segunda = apresenta(m);
    void m.estrela.parar();
    segunda.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(200);
    await expect(segunda).rejects.toMatchObject({ name: "AbortError" });
    expect(m.porta.start).toHaveBeenCalledOnce();
  });
});

describe("o que quem apresenta ajusta", () => {
  it("a resolução e os quadros vão à fonte, e o que vale é o que ela ficou entregando", async () => {
    const m = montar();
    const imagem = trilha("video", "Tela 1", { height: 486, frameRate: 29.97 });
    m.captura.capturar.mockResolvedValueOnce(fluxo(imagem));
    expect(m.estrela.perfilDeCaptura()).toEqual({ height: null, frameRate: null });
    expect(await m.estrela.definirCaptura({ height: 480, frameRate: 30 })).toEqual({ height: null, frameRate: null });
    await apresenta(m);
    expect(await m.estrela.definirCaptura({ height: 480, frameRate: 30 })).toEqual({ height: 486, frameRate: 30 });
    expect(imagem.applyConstraints).toHaveBeenLastCalledWith({ height: { max: 480 }, frameRate: { max: 30 } });
    // "Como a fonte entregar" desfaz o pedido de antes.
    await m.estrela.definirCaptura({ height: null, frameRate: null });
    expect(imagem.applyConstraints).toHaveBeenLastCalledWith({});
    imagem.applyConstraints.mockRejectedValueOnce(new Error("não"));
    expect(await m.estrela.definirCaptura({ height: 2_160, frameRate: null })).toEqual({ height: 486, frameRate: 30 });
  });

  it("a banda, e as telas dos outros, são pedidos ao núcleo", async () => {
    const m = montar();
    await m.estrela.definirQualidade("s1", "low");
    expect(m.porta.setQuality).toHaveBeenCalledExactlyOnceWith({ sessionId: "s1", quality: "low" });
    expect(await m.estrela.assistir("dela")).toBe(BIA);
    await m.estrela.deixarDeAssistir("dela");
    expect(m.porta.leave).toHaveBeenCalledExactlyOnceWith({ sessionId: "dela" });
  });
});

it.each([
  ["Planilha de mesas", "Planilha de mesas"],
  ["screen:-3:0", ""],
  ["web-contents-media-stream://3:1", ""],
  ["window:104857604:0", "Janela"],
  ["", ""],
])("a fonte %j aparece como %j", (rotulo, nome) => expect(nomeDaFonte(rotulo)).toBe(nome));
