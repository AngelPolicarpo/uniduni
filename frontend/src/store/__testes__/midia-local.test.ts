/**
 * §17.2/§17.5 (emenda de 2026-09-06) — **o ciclo de vida da captura local**.
 *
 * O que se afirma: nenhuma captura desta máquina sobrevive ao fim da chamada, nem à troca
 * de canal, nem à reentrada. Câmera e tela são dispositivos do SO — a luz acesa e o
 * indicador de gravação são o que o usuário vê quando o produto esquece de fechá-los — e
 * "esquecer a referência" não fecha nada.
 *
 * Verificado por mutação: apagar o `portaDeTela?.parar()` de `leave` derruba o primeiro
 * caso; apagar os dois de `join` derruba o segundo; apagar o bloco de limpeza de
 * `retryJoin` derruba o terceiro e o quarto.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSettingsStore } from "../settingsStore";
import {
  useVoiceStore,
  type PortaDeCamera,
  type PortaDeMalha,
  type PortaDeTelaStore,
} from "../voiceStore";

const CANAL = {
  id: "ch-voz",
  communityId: "c1",
  name: "sala",
  type: "voice" as const,
  categoryId: "cat-1",
};
const OUTRO_CANAL = { ...CANAL, id: "ch-voz-2" };
const EU = "aa".repeat(32);

function portas() {
  const camera = { ligar: vi.fn(async () => ({ erro: null })), desligar: vi.fn(async () => undefined) };
  const tela = {
    apresentar: vi.fn(async () => ({ sessionId: "s1", sourceLabel: "Tela 1", comAudio: false })),
    parar: vi.fn(async () => undefined),
    assistir: vi.fn(async () => ({ erro: null })),
    definirQualidade: vi.fn(async () => true),
    definirCaptura: vi.fn(async (a: unknown) => a),
    perfilDeCaptura: vi.fn(() => ({ height: null, frameRate: null })),
  };
  const malha = {
    entrar: vi.fn(async () => undefined),
    sair: vi.fn(async () => undefined),
    mudarSelf: vi.fn(),
    definirMudo: vi.fn(),
    definirSurdo: vi.fn(),
    definirVolume: vi.fn(),
    definirMusica: vi.fn(async () => ({ erro: null })),
    definirVolumeMusica: vi.fn(),
    fluxosParaGravacao: vi.fn(() => []),
  };
  useVoiceStore.getState().configurarCamera(camera as unknown as PortaDeCamera);
  useVoiceStore.getState().configurarTela(tela as unknown as PortaDeTelaStore);
  useVoiceStore.getState().configurarVoz(malha as unknown as PortaDeMalha);
  return { camera, tela, malha };
}

/** Uma chamada de pé com câmera ligada, música tocando e a MINHA tela no ar. */
function comMidiaLigada(p: ReturnType<typeof portas>) {
  useVoiceStore.getState().join(CANAL as never, EU);
  useVoiceStore.setState({
    stage: "connected",
    musicaAtiva: true,
    shareSessionId: "s1",
    shares: [
      {
        sessionId: "s1",
        presenterId: EU,
        channelId: CANAL.id,
        viewerCount: 1,
        quality: "balanced",
        phase: "live",
        sourceLabel: "Tela 1",
        comAudio: false,
        motivoDaFalha: null,
        saude: [],
        oculto: false,
      },
    ],
    participants: [
      {
        identityId: EU,
        speaking: false,
        muted: false,
        deafened: false,
        cameraOn: true,
        sharingScreen: true,
        connectionToMe: "ok",
      },
    ],
  });
  // O `join` da montagem também para as capturas (é o que o segundo caso afirma); o que
  // cada `it` mede é a ação dele.
  p.camera.desligar.mockClear();
  p.tela.parar.mockClear();
}

describe("a captura local não sobrevive à chamada (§17.2/§17.5, 2026-09-06)", () => {
  beforeEach(() => {
    useVoiceStore.getState().configurarCamera(null);
    useVoiceStore.getState().configurarTela(null);
    useVoiceStore.getState().configurarVoz(null);
    useVoiceStore.setState({ shares: [], shareSessionId: null, musicaAtiva: false });
  });

  it("sair da chamada para a captura de tela, não só a da câmera", () => {
    const p = portas();
    comMidiaLigada(p);

    useVoiceStore.getState().leave();

    // As duas: a tela leva o áudio do sistema junto, e o indicador de gravação do SO fica
    // aceso sobre uma sessão que acabou.
    expect(p.camera.desligar).toHaveBeenCalled();
    expect(p.tela.parar).toHaveBeenCalled();
    expect(useVoiceStore.getState().channelId).toBeNull();
  });

  it("trocar de canal de voz mata a câmera e a tela do canal anterior", () => {
    const p = portas();
    comMidiaLigada(p);

    useVoiceStore.getState().join(OUTRO_CANAL as never, EU);

    expect(p.camera.desligar).toHaveBeenCalled();
    expect(p.tela.parar).toHaveBeenCalled();
    // E o estado da chamada nova nasce sem nada da anterior.
    expect(useVoiceStore.getState().shares).toEqual([]);
    expect(
      useVoiceStore.getState().participants.find((x) => x.identityId === EU)?.cameraOn,
    ).toBe(false);
  });

  it("a reentrada por epoch para as capturas — o transporte volta limpo, o store também", () => {
    const p = portas();
    comMidiaLigada(p);

    useVoiceStore.getState().retryJoin();

    expect(p.camera.desligar).toHaveBeenCalled();
    expect(p.tela.parar).toHaveBeenCalled();
    expect(p.malha.entrar).toHaveBeenCalled();
  });

  it("a reentrada apaga câmera, música e tela do estado — sem isso a tela mente", () => {
    const p = portas();
    comMidiaLigada(p);

    useVoiceStore.getState().retryJoin();

    const st = useVoiceStore.getState();
    // Nada disto volta sozinho: `malha.entrar` limpa o próprio estado (conexões fechadas,
    // vídeo local zerado, mistura encerrada) e nunca avisa o store.
    expect(st.musicaAtiva).toBe(false);
    expect(st.shares).toEqual([]);
    expect(st.shareSessionId).toBeNull();
    expect(st.participants.find((x) => x.identityId === EU)?.cameraOn).toBe(false);
    expect(st.participants.find((x) => x.identityId === EU)?.sharingScreen).toBe(false);
    // A chamada em si volta a tentar: a limpeza é da mídia, não da voz.
    expect(st.stage).toBe("connecting");
  });
});

/**
 * §8, 1.1 — quem entra calado entra com o microfone cortado, por qualquer porta. O corte precisa
 * vir antes de a malha capturar: depois dela, havia um trecho aberto do tamanho da espera pelo host.
 */
describe("o microfone na entrada", () => {
  const eu = () => useVoiceStore.getState().participants.find((p) => p.identityId === EU);
  const entrarPor = {
    "entrar no canal": () => useVoiceStore.getState().join(CANAL as never, EU),
    "tentar de novo": () => useVoiceStore.getState().retryJoin(),
    "voltar quando o host volta": () => {
      useVoiceStore.setState({ stage: "reconnecting" });
      useVoiceStore.getState().voltarAChamada();
    },
  };
  /** Numa chamada de pé, com o microfone aberto; as portas só contam o que vier depois. */
  function preparar(ajustes: { ptt?: boolean; mudo?: boolean }) {
    const p = portas();
    useVoiceStore.getState().join(CANAL as never, EU);
    useSettingsStore.setState({ pttAtivo: ajustes.ptt ?? false });
    useVoiceStore.setState({ selfMuted: ajustes.mudo ?? false });
    const ordem: string[] = [];
    p.malha.definirMudo.mockReset().mockImplementation((m: boolean) => void ordem.push(m ? "corta" : "abre"));
    p.malha.entrar.mockReset().mockImplementation(async () => void ordem.push("entra"));
    return { ...p, ordem };
  }
  afterEach(() => {
    useVoiceStore.getState().leave();
    useSettingsStore.setState({ pttAtivo: false });
    useVoiceStore.setState({ selfMuted: false, selfDeafened: false });
  });

  for (const [porta, entrar] of Object.entries(entrarPor)) {
    it(`mudo na barra de usuário: ${porta} corta antes de capturar`, () => {
      const { ordem } = preparar({ mudo: true });
      entrar();
      expect(ordem).toEqual(["corta", "entra"]);
      expect(eu()?.muted).toBe(true);
    });

    it(`com "Apertar para falar": ${porta} começa calado, mesmo com o microfone aberto antes`, () => {
      const { ordem } = preparar({ ptt: true });
      entrar();
      expect(ordem).toEqual(["corta", "entra"]);
      expect(eu()?.muted).toBe(true);
      // E a tecla abre: a preferência acompanhou o corte.
      useVoiceStore.getState().aplicarPTT(true);
      expect(ordem.at(-1)).toBe("abre");
    });

    it(`com o microfone aberto, ${porta} não o corta`, () => {
      const { ordem } = preparar({});
      entrar();
      expect(ordem).toEqual(["entra"]);
      expect(eu()?.muted).toBe(false);
    });
  }

  it("o roster de quem acabou de entrar não mostra aberto o microfone que está cortado", () => {
    portas();
    useVoiceStore.setState({ selfMuted: true, selfDeafened: true });
    useVoiceStore.getState().join(CANAL as never, EU);
    // O host ainda não soube: `voice.join` não leva o mudo, e o primeiro roster sai sem ele.
    useVoiceStore.getState().aplicarRoster([{ keyHex: EU, muted: false, deafened: false }]);
    expect(eu()).toMatchObject({ muted: true, deafened: true });
  });

  it("soltar a tecla fecha o microfone mesmo quando quem o calava era o host", () => {
    const p = portas();
    useSettingsStore.setState({ pttAtivo: true });
    useVoiceStore.getState().join(CANAL as never, EU);
    // Na fila do karaokê: a pessoa aperta a tecla fora da vez, e o host segue dizendo "mudo".
    useVoiceStore.getState().aplicarPTT(true);
    useVoiceStore.getState().aplicarRoster([{ keyHex: EU, muted: true }]);
    useVoiceStore.getState().aplicarPTT(false);
    // A vez chega sem a tecla apertada.
    useVoiceStore.getState().aplicarRoster([{ keyHex: EU, muted: false }]);
    expect(p.malha.definirMudo).toHaveBeenLastCalledWith(true);
    expect(eu()?.muted).toBe(true);
  });
});

describe("silenciar outro participante sai da máquina (§17.4 L-12, 2026-09-06)", () => {
  beforeEach(() => {
    useVoiceStore.getState().configurarVoz(null);
    useVoiceStore.setState({ participants: [] });
  });

  it("o clique chama `voice.muteParticipant` — pintar o ícone local não cala ninguém", () => {
    const mutarParticipante = vi.fn(async () => undefined);
    useVoiceStore.getState().configurarVoz({
      entrar: vi.fn(async () => undefined),
      sair: vi.fn(async () => undefined),
      mudarSelf: vi.fn(),
      definirMudo: vi.fn(),
      definirSurdo: vi.fn(),
      definirVolume: vi.fn(),
      definirMusica: vi.fn(async () => ({ erro: null })),
      definirVolumeMusica: vi.fn(),
      fluxosParaGravacao: vi.fn(() => []),
      mutarParticipante,
    } as unknown as PortaDeMalha);
    useVoiceStore.getState().join(CANAL as never, EU);

    const outro = "bb".repeat(32);
    useVoiceStore.getState().setParticipantMuted(outro, true);

    // O conselho de L-12 viaja pelo host, que marca o roster do alvo; o cliente dele lê
    // isso como imposição e corta a própria trilha.
    expect(mutarParticipante).toHaveBeenCalledWith(outro, true);
  });
});

describe("consentimento de relay voluntário (§15.4 / §15.5 / §17.7)", () => {
  it("pedirConsentimento popula consentRequest e respondConsent notifica portaDeMalha", () => {
    const responderConsentimento = vi.fn(async () => undefined);
    useVoiceStore.getState().configurarVoz({
      entrar: vi.fn(async () => undefined),
      sair: vi.fn(async () => undefined),
      mudarSelf: vi.fn(),
      definirMudo: vi.fn(),
      definirSurdo: vi.fn(),
      definirVolume: vi.fn(),
      definirMusica: vi.fn(async () => ({ erro: null })),
      definirVolumeMusica: vi.fn(),
      fluxosParaGravacao: vi.fn(() => []),
      responderConsentimento,
    } as unknown as PortaDeMalha);

    useVoiceStore.getState().pedirConsentimento({
      communityId: "c1",
      reason: "NAT simétrico exige mediação voluntária.",
    });

    expect(useVoiceStore.getState().consentRequest).toEqual({
      communityId: "c1",
      reason: "NAT simétrico exige mediação voluntária.",
    });

    useVoiceStore.getState().respondConsent(true, true);

    expect(responderConsentimento).toHaveBeenCalledWith({
      communityId: "c1",
      accept: true,
      remember: true,
    });
    expect(useVoiceStore.getState().consentRequest).toBeNull();
    expect(useVoiceStore.getState().relayDecisionByCommunity["c1"]).toBe(true);
  });
});

describe("Modo Música: um pedido por vez (§17.5, emenda de 2026-12-22)", () => {
  type Desfecho = { erro: null | "recusada" };

  /** A captura fica pendente até o teste responder, como com a caixa do sistema aberta. */
  function comMusicaPendente() {
    const { malha } = portas();
    const respostas: Array<(d: Desfecho) => void> = [];
    const definir = malha.definirMusica as unknown as ReturnType<typeof vi.fn>;
    definir.mockImplementation((ligada: boolean) =>
      ligada ? new Promise<Desfecho>((resolve) => respostas.push(resolve)) : Promise.resolve({ erro: null }),
    );
    useVoiceStore.setState({ musicaMutarMic: false });
    useVoiceStore.getState().join(CANAL as never, EU);
    const pedidos = () => definir.mock.calls.filter(([ligada]) => ligada === true).length;
    return { definir, respostas, pedidos };
  }
  const voz = () => useVoiceStore.getState();

  it("o segundo clique não abre outra captura, e a música que ligou fica ligada", async () => {
    const { respostas, pedidos } = comMusicaPendente();
    const primeiro = voz().toggleMusica();
    const segundo = voz().toggleMusica();
    expect(pedidos()).toBe(1);
    expect(voz()).toMatchObject({ musicaPendente: true, musicaAtiva: false });

    respostas[0]!({ erro: null });
    await Promise.all([primeiro, segundo]);
    expect(voz()).toMatchObject({ musicaPendente: false, musicaAtiva: true, musicaErro: null });
  });

  it("a recusa libera o botão, com o motivo", async () => {
    const { respostas, pedidos } = comMusicaPendente();
    const primeiro = voz().toggleMusica();
    respostas[0]!({ erro: "recusada" });
    await primeiro;
    expect(voz()).toMatchObject({ musicaPendente: false, musicaAtiva: false });
    expect(voz().musicaErro).toMatch(/não foi possível capturar/i);

    // Tentar de novo tira o erro antigo da tela já no clique.
    void voz().toggleMusica();
    expect(pedidos()).toBe(2);
    expect(voz()).toMatchObject({ musicaPendente: true, musicaErro: null });
  });

  it("uma exceção no caminho também libera o botão", async () => {
    const { definir } = comMusicaPendente();
    definir.mockRejectedValueOnce(new Error("ponte caiu"));
    await voz().toggleMusica();
    expect(voz()).toMatchObject({ musicaPendente: false, musicaAtiva: false });
    expect(voz().musicaErro).not.toBeNull();
  });

  it("sair da chamada com o pedido aberto: o que vier depois é desligado, e não anunciado", async () => {
    const { definir, respostas } = comMusicaPendente();
    const pedido = voz().toggleMusica();
    voz().leave();
    respostas[0]!({ erro: null });
    await pedido;
    expect(definir).toHaveBeenLastCalledWith(false);
    expect(voz()).toMatchObject({ musicaPendente: false, musicaAtiva: false, musicaErro: null });
  });
});

describe("o desfecho de uma transmissão que já foi parada não mexe na seguinte (2026-12-22)", () => {
  it.each(["concluiu", "falhou"])("a primeira %s depois de a segunda começar", async (como) => {
    const { tela } = portas();
    const desfechos: Array<{ ok: (r: unknown) => void; erro: (e: unknown) => void }> = [];
    (tela.apresentar as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((ok, erro) => desfechos.push({ ok, erro })),
    );
    const voz = () => useVoiceStore.getState();
    voz().join(CANAL as never, EU);
    voz().startShare({ kind: "screen" });
    voz().stopShare();
    voz().startShare({ kind: "screen" });

    if (como === "concluiu") desfechos[0]!.ok({ sessionId: "velha", sourceLabel: "Tela 1", comAudio: false });
    else desfechos[0]!.erro(new Error("x"));
    await new Promise((r) => setTimeout(r));
    expect(voz().shares).toHaveLength(1);
    expect(voz().shares[0]).toMatchObject({ sessionId: "", phase: "starting", motivoDaFalha: null });
    expect(voz().shareSessionId).toBeNull();

    desfechos[1]!.ok({ sessionId: "nova", sourceLabel: "Tela 2", comAudio: false });
    await vi.waitFor(() => expect(voz().shares[0]).toMatchObject({ sessionId: "nova", phase: "live" }));
  });
});
