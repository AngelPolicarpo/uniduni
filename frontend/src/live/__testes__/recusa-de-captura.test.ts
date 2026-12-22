/**
 * §17.5 (emenda de 2026-12-22) — a captura que não acontece diz por quê, e não tranca a próxima.
 *
 * O caminho é o do produto: `capturarTela` lê o motivo no main, a `EstrelaDeTela` real o avisa
 * e o `voiceStore` real o mostra. O host daqui faz o que o de verdade faz e que escondia o
 * erro: `share.stopped` chega ANTES da resposta de `share.stop`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useVoiceStore, type PortaDeTelaStore } from "../../store/voiceStore";
import { capturarTela, motivoDaFalhaDeCaptura } from "../recusaDeCaptura";
import { EstrelaDeTela } from "../tela";

const EU = "aa".repeat(32);
const CANAL = { id: "ch-voz", communityId: "c1", name: "sala", type: "voice" as const, categoryId: "cat-1" };

/** O erro que o Chromium entrega para TODA recusa do main, desistência inclusive. */
const recusaDoChromium = () =>
  Object.assign(new Error("Invalid capture constraints"), { name: "AbortError" });

const getDisplayMedia = vi.fn<(o: DisplayMediaStreamOptions) => Promise<MediaStream>>();
const captureOutcome = vi.fn<() => Promise<string | null>>();

function streamDeTela(): MediaStream {
  const video = { kind: "video", label: "Tela 1", stop: vi.fn(), onended: null, getSettings: () => ({}) };
  return {
    getVideoTracks: () => [video],
    getAudioTracks: () => [],
    getTracks: () => [video],
  } as unknown as MediaStream;
}

/** Store e estrela reais, ligados como em `configurarTela` (`sincronizacao.ts`). */
function montar() {
  const voz = () => useVoiceStore.getState();
  let sessoes = 0;
  const start = vi.fn(async () => {
    const sessionId = `s${++sessoes}`;
    voz().telaComecou({ sessionId, presenterKey: EU, channelId: CANAL.id });
    return { sessionId };
  });
  const estrela = new EstrelaDeTela(
    {
      start,
      stop: async ({ sessionId }) => {
        voz().telaParou(sessionId);
      },
      join: async () => ({ ticketId: "t", presenterKey: "" }),
      leave: async () => undefined,
      setQuality: async () => ({ applied: true }),
      report: async () => undefined,
    },
    { pares: () => [], enviarTrilha: async () => null, viaRelay: async () => false },
    {
      declararSessao: async () => undefined,
      capturar: ({ audio }) => capturarTela({ video: true, audio }),
    },
    { aoFalhar: (motivo) => voz().telaFalhou(motivo), aoEncerrarNaFonte: () => voz().stopShare() },
  );
  voz().configurarTela({
    apresentar: async (a: Parameters<PortaDeTelaStore["apresentar"]>[0]) => {
      const r = await estrela.apresentar({ ...a, euHex: EU });
      return { sessionId: r.sessionId, sourceLabel: estrela.rotuloDaFonte, comAudio: estrela.comAudio };
    },
    parar: () => estrela.parar(),
    assistir: async () => ({ erro: null }),
    deixarDeAssistir: async () => undefined,
    definirQualidade: async () => true,
    definirCaptura: async (a: { height: number | null; frameRate: number | null }) => a,
    perfilDeCaptura: () => ({ height: null, frameRate: null }),
  } as unknown as PortaDeTelaStore);
  voz().configurarVoz(null);
  voz().join(CANAL as never, EU);
  return { start, estrela };
}

const minha = () => useVoiceStore.getState().shares.find((s) => s.presenterId === EU);

beforeEach(() => {
  getDisplayMedia.mockReset().mockRejectedValue(recusaDoChromium());
  captureOutcome.mockReset().mockResolvedValue(null);
  vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia } });
  vi.stubGlobal("window", { electron: { captureOutcome } });
  useVoiceStore.setState({ shares: [], shareSessionId: null });
});

afterEach(() => {
  useVoiceStore.getState().leave();
  useVoiceStore.getState().configurarTela(null);
  vi.unstubAllGlobals();
});

describe("a recusa do main aparece, com o motivo", () => {
  it.each([
    ["fonte-sumiu", /não está mais aberto/i],
    ["nucleo-negou", /não foi autorizada/i],
    ["falha-no-caminho", /não conseguiu iniciar/i],
    // Concedida e mesmo assim falhou: o Chromium também diz `AbortError` ao não abrir a fonte.
    ["concedida", /não conseguiu iniciar/i],
    // O pedido morreu antes do handler: não houve caixa nenhuma em que desistir.
    [null, /não conseguiu iniciar/i],
    ["um-desfecho-de-shell-mais-novo", /não conseguiu iniciar/i],
  ])("%s", async (desfecho, frase) => {
    captureOutcome.mockResolvedValue(desfecho);
    const { start, estrela } = montar();
    useVoiceStore.getState().startShare({ kind: "window", sourceId: "window:7:0" });

    await vi.waitFor(() => expect(minha()?.phase).toBe("failed"));
    // O cartão sobrevive ao `share.stopped` que a própria falha provoca, e ao fim do pedido.
    await estrela.parar();
    expect(start).toHaveBeenCalledOnce();
    expect(minha()?.phase).toBe("failed");
    expect(minha()?.motivoDaFalha).toMatch(frase);
    const voz = useVoiceStore.getState();
    expect(voz.shareSessionId).toBeNull();
    expect(voz.participants.find((p) => p.identityId === EU)?.sharingScreen).toBe(false);
  });

  it("fechar a caixa do sistema continua sem erro: é desistência", async () => {
    captureOutcome.mockResolvedValue("seletor-cancelado");
    montar();
    useVoiceStore.getState().startShare({ kind: "screen" });
    expect(minha()?.phase).toBe("starting");
    await vi.waitFor(() => expect(minha()).toBeUndefined());
  });

  it("sem `captureOutcome` (navegador, shell anterior), a desistência do navegador fica calada", async () => {
    vi.stubGlobal("window", {});
    const erro = recusaDoChromium();
    getDisplayMedia.mockRejectedValue(erro);
    await expect(capturarTela({ video: true })).rejects.toBe(erro);
    expect(motivoDaFalhaDeCaptura(erro)).toBeNull();
    expect(motivoDaFalhaDeCaptura(Object.assign(new Error("x"), { name: "NotReadableError" }))).toMatch(/não foi possível/i);
  });
});

describe("compartilhar de novo depois de uma falha", () => {
  it("a escolha nova vale: o cartão do erro não ocupa a vez", async () => {
    captureOutcome.mockResolvedValue("fonte-sumiu");
    const { start } = montar();
    useVoiceStore.getState().startShare({ kind: "window", sourceId: "window:7:0" });
    await vi.waitFor(() => expect(minha()?.phase).toBe("failed"));

    getDisplayMedia.mockResolvedValue(streamDeTela());
    useVoiceStore.getState().startShare({ kind: "screen", sourceId: "screen:0:0", quality: "high" });
    await vi.waitFor(() => expect(minha()?.phase).toBe("live"));
    expect(start).toHaveBeenCalledTimes(2);
    expect(useVoiceStore.getState().shares).toHaveLength(1);
    expect(minha()).toMatchObject({ sessionId: "s2", quality: "high", motivoDaFalha: null });
  });

  it("a que está começando, ou no ar, continua sendo uma só", async () => {
    getDisplayMedia.mockResolvedValue(streamDeTela());
    const { start } = montar();
    useVoiceStore.getState().startShare({ kind: "screen" });
    useVoiceStore.getState().startShare({ kind: "screen" });
    await vi.waitFor(() => expect(minha()?.phase).toBe("live"));
    useVoiceStore.getState().startShare({ kind: "screen" });
    await Promise.resolve();
    expect(start).toHaveBeenCalledOnce();
    expect(minha()?.phase).toBe("live");
  });

  it("encerrada pelo host já no ar, a minha sai da tela como antes", async () => {
    getDisplayMedia.mockResolvedValue(streamDeTela());
    montar();
    useVoiceStore.getState().startShare({ kind: "screen" });
    await vi.waitFor(() => expect(minha()?.phase).toBe("live"));
    useVoiceStore.getState().telaParou("s1");
    expect(minha()).toBeUndefined();
  });
});

/**
 * A caixa do sistema é da pessoa e fica aberta quanto ela quiser. "Parar" e "Compartilhar" de
 * novo acontecem com ela na tela, e o que ela responder depois é de uma transmissão que já não
 * existe. Verificado por mutação: sem a conferência na estrela, ou sem a do store, a captura
 * nova fica no ar sem palco nenhum — sem botão de parar.
 */
describe("parar e recomeçar com a caixa do sistema aberta (emenda de 2026-12-22)", () => {
  /** Cada `getDisplayMedia` é uma caixa aberta, que o teste responde quando quiser. */
  function caixas() {
    const abertas: Array<{ escolher: (s: MediaStream) => void; fechar: () => void }> = [];
    getDisplayMedia.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          abertas.push({ escolher: resolve, fechar: () => reject(recusaDoChromium()) });
        }),
    );
    return abertas;
  }
  const caixa = (abertas: unknown[], n: number) => vi.waitFor(() => expect(abertas).toHaveLength(n));
  const voz = () => useVoiceStore.getState();

  it("desistir na caixa velha não leva a transmissão nova junto", async () => {
    captureOutcome.mockResolvedValue("seletor-cancelado");
    const abertas = caixas();
    const { estrela } = montar();
    voz().startShare({ kind: "screen" });
    await caixa(abertas, 1);
    voz().stopShare();
    voz().startShare({ kind: "screen" });

    abertas[0]!.fechar();
    await caixa(abertas, 2);
    expect(minha()?.phase).toBe("starting");
    abertas[1]!.escolher(streamDeTela());

    await vi.waitFor(() => expect(minha()?.phase).toBe("live"));
    expect(minha()?.sessionId).toBe("s2");
    expect(voz().shareSessionId).toBe("s2");
    expect(estrela.stream).not.toBeNull();
  });

  it("escolher na caixa velha não anuncia transmissão nenhuma, e a captura dela para", async () => {
    const abertas = caixas();
    const { estrela } = montar();
    voz().startShare({ kind: "screen" });
    await caixa(abertas, 1);
    voz().stopShare();
    voz().startShare({ kind: "screen" });

    const velha = streamDeTela();
    abertas[0]!.escolher(velha);
    await caixa(abertas, 2);
    expect(velha.getVideoTracks()[0]!.stop).toHaveBeenCalled();
    // A segunda caixa ainda está aberta: dizer "no ar" aqui seria mentira.
    expect(minha()?.phase).toBe("starting");

    const nova = streamDeTela();
    abertas[1]!.escolher(nova);
    await vi.waitFor(() => expect(minha()?.phase).toBe("live"));
    expect(estrela.stream).toBe(nova);
    expect(nova.getVideoTracks()[0]!.stop).not.toHaveBeenCalled();
  });

  it("a falha da caixa velha não vira o cartão de erro da nova", async () => {
    captureOutcome.mockResolvedValue("fonte-sumiu");
    const abertas = caixas();
    montar();
    voz().startShare({ kind: "screen" });
    await caixa(abertas, 1);
    voz().stopShare();
    voz().startShare({ kind: "screen" });

    abertas[0]!.fechar();
    await caixa(abertas, 2);
    expect(minha()).toMatchObject({ phase: "starting", motivoDaFalha: null });
  });

  it.each(["parar", "sair da chamada"])("%s com a caixa aberta: escolher depois não captura", async (como) => {
    const abertas = caixas();
    const { estrela, start } = montar();
    voz().startShare({ kind: "screen" });
    await caixa(abertas, 1);
    if (como === "parar") voz().stopShare();
    else voz().leave();

    const tela = streamDeTela();
    abertas[0]!.escolher(tela);
    await estrela.parar();
    expect(tela.getVideoTracks()[0]!.stop).toHaveBeenCalled();
    expect(estrela.stream).toBeNull();
    expect(estrela.sessionId).toBeNull();
    expect(voz().shares).toEqual([]);
    expect(start).toHaveBeenCalledOnce();
  });

  it("a tentativa que foi parada ainda na fila nem pergunta ao host", async () => {
    const abertas = caixas();
    const { estrela, start } = montar();
    voz().startShare({ kind: "screen" });
    await caixa(abertas, 1);
    voz().stopShare();
    voz().startShare({ kind: "screen" });
    voz().stopShare();

    abertas[0]!.fechar();
    await estrela.parar();
    expect(start).toHaveBeenCalledOnce();
    expect(abertas).toHaveLength(1);
    expect(voz().shares).toEqual([]);
  });
});
