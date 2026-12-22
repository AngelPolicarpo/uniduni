/**
 * §17.5 / §87 — de quem é cada controle da tela.
 *
 * O que se afirma: o perfil de qualidade e a captura (resolução e taxa de quadros) são
 * comandos de **quem apresenta** e não saem da máquina de quem assiste; e o único controle
 * do espectador — ocultar o vídeo recebido — é **sair da audiência daquela tela**
 * (emenda de 2026-12-07, B37): `share.leave` ao ocultar, `share.join` ao mostrar, e nada
 * que alcance o perfil ou a captura de quem apresenta.
 *
 * Verificado por mutação: remover o `if (share.presenterId !== localId) return;` de
 * `setQuality` derruba o caso do espectador, que é exatamente o defeito relatado — o
 * controle da transmissão alheia aparecendo para quem só assiste.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  limparTodosTimeoutsDeTela,
  useVoiceStore,
  type PortaDeTelaStore,
} from "../../store/voiceStore";

const CANAL = {
  id: "ch-voz",
  communityId: "c1",
  name: "sala",
  type: "voice" as const,
  categoryId: "cat-1",
};

const EU = "aa".repeat(32);
const OUTRO = "bb".repeat(32);

function portaFalsa() {
  const porta = {
    apresentar: vi.fn(async () => ({ sessionId: "s1", sourceLabel: "Tela 1", comAudio: false })),
    parar: vi.fn(async () => undefined),
    definirQualidade: vi.fn(async () => true),
    definirCaptura: vi.fn(async (a: { height: number | null; frameRate: number | null }) => a),
    perfilDeCaptura: vi.fn(() => ({ height: 1080, frameRate: 60 })),
    assistir: vi.fn(async (_sessionId: string): Promise<{ erro: string | null }> => ({ erro: null })),
    deixarDeAssistir: vi.fn(async (_sessionId: string) => undefined),
  };
  useVoiceStore.getState().configurarTela(porta as unknown as PortaDeTelaStore);
  return porta;
}

/** Uma sessão de tela viva com o papel pedido, sem passar pela estrela real. */
function comTela(papel: "apresentador" | "espectador") {
  const porta = portaFalsa();
  useVoiceStore.getState().configurarVoz(null);
  useVoiceStore.getState().join(CANAL as never, EU);
  useVoiceStore.setState({
    shareSessionId: papel === "apresentador" ? "s1" : null,
    capturaDaTela: { height: 1080, frameRate: 60 },
    shares: [
      {
        sessionId: "s1",
        presenterId: papel === "apresentador" ? EU : OUTRO,
        channelId: CANAL.id,
        viewerCount: 1,
        quality: "balanced",
        phase: "live",
        chegou: true,
        sourceLabel: "",
        comAudio: false,
        motivoDaFalha: null,
        saude: [],
        oculto: false,
      },
    ],
  });
  /*
   * O `join` acima é MONTAGEM, não o que cada caso exercita — e ele legitimamente para a
   * captura da chamada anterior (a câmera e a tela não sobrevivem à troca de canal, §17.2 /
   * §17.5 A19). Sem limpar aqui, a chamada de `parar` da montagem seria contada como se
   * tivesse saído da ação sob teste. O que cada `it` afirma continua sendo sobre a ação.
   */
  for (const espiao of Object.values(porta)) espiao.mockClear();
  return porta;
}

describe("controles da tela — o que sai da máquina de quem transmite é de quem transmite", () => {
  beforeEach(() => {
    // "Mostrar" arma o prazo de início de verdade; o de um caso não pode estourar no outro.
    limparTodosTimeoutsDeTela();
    useVoiceStore.getState().configurarTela(null);
    useVoiceStore.setState({ shares: [], shareSessionId: null });
  });

  it("o apresentador define o perfil, e o estado só muda quando o host aceita", async () => {
    const porta = comTela("apresentador");

    useVoiceStore.getState().setQuality("high");
    await vi.waitFor(() => expect(porta.definirQualidade).toHaveBeenCalledWith("s1", "high"));

    expect(useVoiceStore.getState().shares[0]?.quality).toBe("high");
  });

  it("o host recusando deixa o rótulo como estava — nada de anunciar o que não vale", async () => {
    const porta = comTela("apresentador");
    porta.definirQualidade.mockResolvedValueOnce(false);

    useVoiceStore.getState().setQuality("low");
    await vi.waitFor(() => expect(porta.definirQualidade).toHaveBeenCalled());

    expect(useVoiceStore.getState().shares[0]?.quality).toBe("balanced");
  });

  it("o espectador não manda no envio alheio: qualidade e captura não saem da máquina dele", () => {
    const porta = comTela("espectador");

    useVoiceStore.getState().setQuality("high");
    useVoiceStore.getState().definirCaptura({ height: 480 });

    expect(porta.definirQualidade).not.toHaveBeenCalled();
    expect(porta.definirCaptura).not.toHaveBeenCalled();
    expect(useVoiceStore.getState().shares[0]?.quality).toBe("balanced");
    expect(useVoiceStore.getState().capturaDaTela).toEqual({ height: 1080, frameRate: 60 });
  });

  // O menu de §87.9 aplica os três valores de uma vez; o teste fixa que **os três** saem,
  // porque um modo que só mudasse a captura mentiria o nome ("Leitura" sem a banda alta).
  it("um modo de transmissão resolve resolução, quadros e banda numa tacada", async () => {
    const porta = comTela("apresentador");

    // "Leitura" = 1080p · 15 fps · alta.
    useVoiceStore.getState().definirCaptura({ height: 1080, frameRate: 15 });
    useVoiceStore.getState().setQuality("high");

    await vi.waitFor(() => {
      expect(porta.definirCaptura).toHaveBeenCalledWith({ height: 1080, frameRate: 15 });
      expect(porta.definirQualidade).toHaveBeenCalledWith("s1", "high");
    });
  });

  it("a captura do apresentador guarda o que a FONTE entregou, não o que foi pedido", async () => {
    const porta = comTela("apresentador");
    // A fonte aproxima: pediram 480, ela entrega 486.
    porta.definirCaptura.mockResolvedValueOnce({ height: 486, frameRate: 60 });

    useVoiceStore.getState().definirCaptura({ height: 480 });
    await vi.waitFor(() =>
      expect(porta.definirCaptura).toHaveBeenCalledWith({ height: 480, frameRate: 60 }),
    );

    expect(useVoiceStore.getState().capturaDaTela).toEqual({ height: 486, frameRate: 60 });
  });

  it("ocultar sai da audiência daquela tela e mostrar entra de novo — nada mais sai daqui", async () => {
    const porta = comTela("espectador");

    useVoiceStore.getState().alternarVideoRecebido("s1");
    expect(useVoiceStore.getState().shares[0]?.oculto).toBe(true);
    // §17.5 (B37): ocultar é `share.leave` — quem apresenta para de enviar a esta máquina.
    expect(porta.deixarDeAssistir).toHaveBeenCalledWith("s1");
    expect(porta.assistir).not.toHaveBeenCalled();
    // A transmissão continua viva do lado de cá: o quadro diz "Vídeo oculto", não "acabou".
    expect(useVoiceStore.getState().shares[0]?.phase).toBe("live");

    useVoiceStore.getState().alternarVideoRecebido("s1");
    expect(useVoiceStore.getState().shares[0]?.oculto).toBe(false);
    // Mostrar é entrar de novo, e quem entra espera a imagem chegar.
    await vi.waitFor(() => expect(porta.assistir).toHaveBeenCalledWith("s1"));
    expect(useVoiceStore.getState().shares[0]?.phase).toBe("starting");

    // Nada disso alcança o que é de quem apresenta: perfil, captura, a sessão dele.
    expect(porta.definirQualidade).not.toHaveBeenCalled();
    expect(porta.definirCaptura).not.toHaveBeenCalled();
    expect(porta.parar).not.toHaveBeenCalled();
    expect(useVoiceStore.getState().shares[0]?.sessionId).toBe("s1");
  });

  it("mostrar de novo sem a imagem voltar cai no prazo de início, com o motivo e a saída", async () => {
    vi.useFakeTimers();
    try {
      comTela("espectador");
      useVoiceStore.getState().alternarVideoRecebido("s1");
      useVoiceStore.getState().alternarVideoRecebido("s1");
      await vi.advanceTimersByTimeAsync(10_000);
      const tela = useVoiceStore.getState().shares[0];
      expect(tela?.phase).toBe("failed");
      expect(tela?.motivoDaFalha).toBe("A transmissão demorou muito para responder.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("oculta, a tela não tem prazo de início a estourar", async () => {
    vi.useFakeTimers();
    try {
      comTela("espectador");
      useVoiceStore.getState().alternarVideoRecebido("s1");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(useVoiceStore.getState().shares[0]?.phase).toBe("live");
      expect(useVoiceStore.getState().shares[0]?.oculto).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("o host recusar a volta vira falha nomeada, e não uma tela presa em \"Preparando…\"", async () => {
    const porta = comTela("espectador");
    porta.assistir.mockResolvedValueOnce({ erro: "Só quem está na chamada pode assistir a esta transmissão." });
    useVoiceStore.getState().alternarVideoRecebido("s1");
    useVoiceStore.getState().alternarVideoRecebido("s1");
    await vi.waitFor(() => expect(useVoiceStore.getState().shares[0]?.phase).toBe("failed"));
    expect(useVoiceStore.getState().shares[0]?.motivoDaFalha).toBe(
      "Só quem está na chamada pode assistir a esta transmissão.",
    );
  });

  it("quem apresenta não oculta a própria transmissão — não há audiência de que sair", () => {
    const porta = comTela("apresentador");
    useVoiceStore.getState().alternarVideoRecebido("s1");
    expect(useVoiceStore.getState().shares[0]?.oculto).toBe(false);
    expect(porta.deixarDeAssistir).not.toHaveBeenCalled();
  });

  it("ocultar morre com a transmissão — a próxima nasce visível", () => {
    comTela("espectador");
    useVoiceStore.getState().alternarVideoRecebido("s1");
    expect(useVoiceStore.getState().shares[0]?.oculto).toBe(true);

    useVoiceStore.getState().telaParou("s1");
    expect(useVoiceStore.getState().shares).toEqual([]);

    useVoiceStore
      .getState()
      .telaComecou({ sessionId: "s2", presenterKey: OUTRO, channelId: CANAL.id });
    expect(useVoiceStore.getState().shares[0]?.oculto).toBe(false);
  });

  // §17.5 (2026-08-26) — o canal aceita várias, e ocultar é **por sessão**.
  it("ocultar uma tela não diz nada sobre a outra", () => {
    comTela("espectador");
    const TERCEIRO = "cc".repeat(32);
    useVoiceStore
      .getState()
      .telaComecou({ sessionId: "s2", presenterKey: TERCEIRO, channelId: CANAL.id });
    expect(useVoiceStore.getState().shares).toHaveLength(2);

    useVoiceStore.getState().alternarVideoRecebido("s1");

    const [a, b] = useVoiceStore.getState().shares;
    expect(a?.oculto).toBe(true);
    expect(b?.oculto).toBe(false);
  });

  it("parar uma transmissão não encerra a outra do mesmo canal", () => {
    comTela("espectador");
    const TERCEIRO = "cc".repeat(32);
    useVoiceStore
      .getState()
      .telaComecou({ sessionId: "s2", presenterKey: TERCEIRO, channelId: CANAL.id });

    useVoiceStore.getState().telaParou("s1");

    const restantes = useVoiceStore.getState().shares;
    expect(restantes).toHaveLength(1);
    expect(restantes[0]?.sessionId).toBe("s2");
  });
});
