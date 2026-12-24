/**
 * §17.5 do lado de QUEM ASSISTE — §94.
 *
 * Duas famílias de defeito, as duas do mesmo tipo: o produto sabia a coisa certa e a
 * aplicava no lugar errado.
 *
 * 1. **Classificar a trilha que chega.** Tela e câmera chegam iguais pela mesma conexão, e
 *    decidir por "existe transmissão viva deste par" classificava como tela a câmera de
 *    alguém cujo `share.join` tinha sido recusado — erro certo e permanente, não janela
 *    estreita.
 * 2. **Falar com a sessão certa.** `telaFalhou` e `retryShare` procuravam sempre a MINHA
 *    transmissão. Para quem assiste ela não existe: o motivo da recusa sumia e o botão
 *    "Tentar de novo" não fazia nada.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useIdentityStore } from "../../store/identityStore";
import { useVoiceStore, type PortaDeTelaStore } from "../../store/voiceStore";
import { entraNaTelaAnunciada } from "../sincronizacao";
import { esquecerTodasAsTelas, guardarTelaRecebida, telaRecebida } from "../telaStreams";

const EU = "aa".repeat(32);
const OUTRO = "bb".repeat(32);

/*
 * §94.1 saiu daqui. A classificação de "tela ou câmera" deixou de ser heurística de quem
 * recebe: com o m-line 2 reservado (§17.2, emenda de 2026-09-03), a malha diz a origem, e
 * quem afirma isso é `voz.test.ts` — no ponto onde o `ontrack` decide. **B41 fechou.**
 */

/* ─── A sessão certa ─────────────────────────────────────────────── */

const CANAL = {
  id: "ch-voz",
  communityId: "c1",
  name: "sala",
  type: "voice" as const,
  categoryId: "cat-1",
};

function portaFalsa() {
  const porta = {
    apresentar: vi.fn(async () => ({ sessionId: "minha", sourceLabel: "Tela 1", comAudio: false })),
    parar: vi.fn(async () => undefined),
    assistir: vi.fn(async (_sessionId: string): Promise<{ erro: string | null }> => ({ erro: null })),
    deixarDeAssistir: vi.fn(async (_sessionId: string) => undefined),
    definirQualidade: vi.fn(async () => true),
    definirCaptura: vi.fn(async (a: { height: number | null; frameRate: number | null }) => a),
    perfilDeCaptura: vi.fn(() => ({ height: 1080, frameRate: 60 })),
    viaRelay: vi.fn(async (_parHex: string) => false),
  };
  useVoiceStore.getState().configurarTela(porta as unknown as PortaDeTelaStore);
  return porta;
}

/** A transmissão de OUTRA pessoa, que eu estou tentando assistir. */
function telaDeOutro() {
  const porta = portaFalsa();
  useVoiceStore.getState().configurarVoz(null);
  useVoiceStore.getState().join(CANAL as never, EU);
  useVoiceStore.getState().telaComecou({
    sessionId: "dele",
    presenterKey: OUTRO,
    channelId: CANAL.id,
  });
  return porta;
}

function tela(sessionId: string) {
  return useVoiceStore.getState().shares.find((s) => s.sessionId === sessionId);
}

describe("§94.3 — a falha de quem assiste é da transmissão que ele assiste", () => {
  beforeEach(() => {
    useVoiceStore.getState().configurarTela(null);
    useVoiceStore.setState({ shares: [], shareSessionId: null });
  });

  it("entrada recusada marca a transmissão DAQUELE par, e o motivo aparece", () => {
    telaDeOutro();

    useVoiceStore.getState().telaFalhou("Só quem está na chamada pode assistir.", "dele");

    expect(tela("dele")?.phase).toBe("failed");
    expect(tela("dele")?.motivoDaFalha).toMatch(/só quem está na chamada/i);
  });

  it("sem id, a falha continua sendo a minha — o caminho de quem tentou apresentar", () => {
    const porta = portaFalsa();
    useVoiceStore.getState().configurarVoz(null);
    useVoiceStore.getState().join(CANAL as never, EU);
    useVoiceStore.getState().startShare({ quality: "balanced" });

    useVoiceStore.getState().telaFalhou("Não foi possível iniciar a transmissão.");

    const minha = useVoiceStore.getState().shares.find((s) => s.presenterId === EU);
    expect(minha?.phase).toBe("failed");
    expect(porta.apresentar).toHaveBeenCalled();
  });

  it("'Tentar de novo' de quem assiste repete o share.join, não a captura alheia", async () => {
    const porta = telaDeOutro();
    useVoiceStore.getState().telaFalhou("Não foi possível entrar na transmissão.", "dele");

    useVoiceStore.getState().retryShare("dele");

    await vi.waitFor(() => expect(porta.assistir).toHaveBeenCalledWith("dele"));
    // Capturar a tela de outra pessoa não é algo que este botão possa fazer.
    expect(porta.apresentar).not.toHaveBeenCalled();
    expect(tela("dele")?.phase).toBe("starting");
  });

  it("a recusa que volta no retry reaparece na tela, em vez de deixar 'Preparando…' para sempre", async () => {
    const porta = telaDeOutro();
    porta.assistir.mockResolvedValueOnce({ erro: "Você não pode mais assistir a esta transmissão." });

    useVoiceStore.getState().retryShare("dele");

    await vi.waitFor(() => expect(tela("dele")?.phase).toBe("failed"));
    expect(tela("dele")?.motivoDaFalha).toMatch(/não pode mais assistir/i);
  });

  it("'Tentar de novo' de quem apresenta continua repetindo a captura", async () => {
    const porta = portaFalsa();
    useVoiceStore.getState().configurarVoz(null);
    useVoiceStore.getState().join(CANAL as never, EU);
    useVoiceStore.getState().startShare({ quality: "high", kind: "window", sourceId: "janela-7" });
    await vi.waitFor(() => expect(porta.apresentar).toHaveBeenCalled());
    porta.apresentar.mockClear();

    useVoiceStore.getState().retryShare("minha");

    await vi.waitFor(() => expect(porta.apresentar).toHaveBeenCalled());
    // A MESMA fonte: tentar de novo repete o pedido inteiro, não "uma janela qualquer".
    expect(porta.apresentar).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "window", sourceId: "janela-7", quality: "high" }),
    );
    expect(porta.assistir).not.toHaveBeenCalled();
  });

  /**
   * `share.started` sai quando o host autoriza, e quem compartilha ainda está com a caixa do
   * sistema aberta. Dizer "demorou muito para responder" acusava um defeito que não havia.
   */
  it("10 s sem a primeira imagem é espera, e não falha (§17.5 / Lacuna 1, emenda de 2026-12-22)", async () => {
    vi.useFakeTimers();
    try {
      telaDeOutro();
      await vi.advanceTimersByTimeAsync(9_999);
      expect(tela("dele")?.espera).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);

      expect(tela("dele")).toMatchObject({ phase: "starting", motivoDaFalha: null });
      expect(tela("dele")?.espera).toMatch(/pode estar escolhendo/i);

      // A imagem chegando limpa a espera, sem passar por erro nenhum.
      useVoiceStore.getState().telaChegou("dele");
      expect(tela("dele")).toMatchObject({ phase: "live", espera: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("'Tentar de novo' durante a espera entra de novo, com o prazo do começo", async () => {
    vi.useFakeTimers();
    try {
      const porta = telaDeOutro();
      await vi.advanceTimersByTimeAsync(10_000);
      useVoiceStore.getState().retryShare("dele");
      expect(porta.assistir).toHaveBeenCalledWith("dele");
      expect(tela("dele")).toMatchObject({ phase: "starting", espera: null });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(tela("dele")?.espera).toMatch(/pode estar escolhendo/i);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sem conexão direta a espera diz por que a tela não vem, e a grade abre para dizer", async () => {
    vi.useFakeTimers();
    try {
      const porta = telaDeOutro();
      porta.viaRelay.mockResolvedValue(true);
      useVoiceStore.getState().setExpanded(false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(porta.viaRelay).toHaveBeenCalledWith(OUTRO);
      expect(tela("dele")?.espera).toMatch(/só vai por conexão direta/);
      expect(useVoiceStore.getState().expanded).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a grade abre com a imagem, e não com o anúncio de quem ainda está escolhendo", () => {
    portaFalsa();
    useVoiceStore.getState().configurarVoz(null);
    useVoiceStore.getState().join(CANAL as never, EU);
    useVoiceStore.getState().setExpanded(false);
    const voz = () => useVoiceStore.getState();

    voz().telaComecou({ sessionId: "dele", presenterKey: OUTRO, channelId: CANAL.id });
    expect(voz().expanded).toBe(false);
    // Quem desistiu na caixa do sistema não deixa a chamada aberta para trás.
    voz().telaParou("dele");
    expect(voz().expanded).toBe(false);

    voz().telaComecou({ sessionId: "dele-2", presenterKey: OUTRO, channelId: CANAL.id });
    voz().telaChegou("dele-2");
    expect(voz().expanded).toBe(true);

    // A trilha se anuncia de novo a cada queda de rede: quem recolheu a chamada já escolheu.
    voz().setExpanded(false);
    voz().telaChegou("dele-2");
    expect(voz().expanded).toBe(false);
  });

  it("telaDoParChegou incrementa telaSeq para que os ouvintes no React reajam", () => {
    const seqInicial = useVoiceStore.getState().telaSeq;
    useVoiceStore.getState().telaDoParChegou(OUTRO);
    expect(useVoiceStore.getState().telaSeq).toBe(seqInicial + 1);
  });

  /**
   * A regressão que a consulta de reserva à malha criava: com os m-lines reservados
   * (§17.2), a malha tem `MediaStream` de tela para todo par da chamada desde a primeira
   * negociação — trilha muda inclusive. `telaRecebida` precisa responder pelo que CHEGOU,
   * porque é ela que decide se `share.started` já pode marcar a transmissão como `live`.
   */
  it("telaRecebida só conhece o que aoChegarVideo guardou, e esquecer esquece", () => {
    esquecerTodasAsTelas();
    expect(telaRecebida(OUTRO)).toBeNull();

    const chegou = { id: "tela-de-verdade" } as unknown as MediaStream;
    guardarTelaRecebida(OUTRO, chegou);
    expect(telaRecebida(OUTRO)).toBe(chegou);

    esquecerTodasAsTelas();
    expect(telaRecebida(OUTRO)).toBeNull();
  });
});

/**
 * §17.5 (emenda de 2026-12-07, B37) — ocultar é sair da audiência por escolha, e a escolha
 * sobrevive a uma reentrega do anúncio.
 *
 * Verificado por mutação: sem a guarda de `oculto` em `entraNaTelaAnunciada`, o
 * `share.started` repetido (o instantâneo de quem reconecta) refaz o `share.join` em
 * silêncio, e a tela que a pessoa recusou volta a gastar o download dela.
 */
describe("B37 — o anúncio de uma tela só vira share.join para quem não a recusou", () => {
  beforeEach(() => {
    useVoiceStore.getState().configurarTela(null);
    useVoiceStore.setState({ shares: [], shareSessionId: null });
    useIdentityStore.setState({ identity: { id: EU } as never });
  });

  it("a tela de outra pessoa, nova, vira share.join", () => {
    expect(entraNaTelaAnunciada("dele", OUTRO)).toBe(true);
  });

  it("a minha não — não se assiste à própria transmissão", () => {
    expect(entraNaTelaAnunciada("minha", EU)).toBe(false);
    expect(entraNaTelaAnunciada("minha", EU.toUpperCase())).toBe(false);
  });

  it("a que eu ocultei não volta sozinha quando o anúncio se repete", () => {
    const porta = telaDeOutro();
    useVoiceStore.setState((st) => ({
      shares: st.shares.map((s) => (s.sessionId === "dele" ? { ...s, phase: "live" as const } : s)),
    }));
    useVoiceStore.getState().alternarVideoRecebido("dele");
    expect(porta.deixarDeAssistir).toHaveBeenCalledWith("dele");

    expect(entraNaTelaAnunciada("dele", OUTRO)).toBe(false);
    // Ocultar é por sessão: outra tela da mesma pessoa, ou de outra, entra normalmente.
    expect(entraNaTelaAnunciada("outra", OUTRO)).toBe(true);
  });
});
