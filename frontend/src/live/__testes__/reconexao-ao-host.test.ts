/**
 * B48 — §17.4 (emenda de 2026-12-01): o host perdeu a sessão da chamada, e a chamada volta
 * sozinha quando ele voltar.
 *
 * O que se afirma: `voice.failed{host-unavailable}` com chamada de pé leva a `reconnecting`
 * (não a `failed`), fecha a malha e tenta voltar na hora; falha passageira mantém a espera,
 * e o `host.statusChanged` de "online" da mesma comunidade tenta de novo; recusa nomeada
 * encerra a espera com o motivo; sair durante a espera é sair. E a fila: quem tinha lugar e
 * voltou sem ele lê por quê; quem voltou com ele (host que manteve a sessão) não lê nada.
 *
 * Verificado por mutação, cada uma derrubando ao menos um caso: tratar `E_HOST_UNAVAILABLE`
 * como recusa (a espera vira falha); ignorar `lugarNaFilaAntes` em `aplicarFila` (o aviso não
 * sai); tirar o `communityId` de `voltarSeOHostVoltou` (o host de OUTRA comunidade dispara a
 * volta); esquecer o "online" que chega com a tentativa em voo (a chamada fica parada); tirar
 * o ramo de `reconnecting` do resync; reconectar chamada já encerrada pelo host; e não guardar
 * o lugar na fila na perda.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { IpcCommandError } from "../../ipc/frames";
import { reentrarVozSePreciso, voltarSeOHostVoltou } from "../sincronizacao";
import { AVISO_DE_LUGAR_PERDIDO, useVoiceStore } from "../../store/voiceStore";

const COMUNIDADE = "c1";
const CANAL = "ch-voz";
const EU = "aa".repeat(32);
const OUTRA = "bb".repeat(32);

const erro = (code: string) => new IpcCommandError({ code, message: code });

function porta(entrar: (a: unknown) => Promise<void>) {
  const sair = vi.fn(async () => undefined);
  const p = {
    entrar: vi.fn(entrar),
    sair,
    mudarSelf: vi.fn(),
    definirMudo: vi.fn(),
    definirSurdo: vi.fn(),
    definirVolume: vi.fn(),
    definirMusica: vi.fn(async () => ({ erro: null })),
    definirVolumeMusica: vi.fn(),
    fluxosParaGravacao: vi.fn(() => []),
  };
  useVoiceStore.getState().configurarVoz(p as never);
  return p;
}

function naChamada(extra: Partial<ReturnType<typeof useVoiceStore.getState>> = {}): void {
  useVoiceStore.setState({
    channelId: CANAL,
    communityId: COMUNIDADE,
    localId: EU,
    stage: "connected",
    motivoDaFalha: null,
    semChamada: null,
    participants: [
      { identityId: EU, speaking: true, muted: false, deafened: false, cameraOn: false, sharingScreen: false, connectionToMe: "ok" },
      { identityId: OUTRA, speaking: false, muted: true, deafened: false, cameraOn: false, sharingScreen: false, connectionToMe: "ok" },
    ],
    fila: null,
    motivoDaFila: null,
    avisoDaFila: null,
    lugarNaFilaAntes: false,
    ...extra,
  });
}

/** Deixa as promessas da tentativa assentarem. */
const assentar = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("B48 — a chamada espera o host e volta sozinha", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useVoiceStore.getState().leave();
  });

  it("perder o host com a chamada de pé é `reconnecting`, com a malha fechada e uma tentativa na hora", async () => {
    const p = porta(async () => {
      throw erro("E_HOST_UNAVAILABLE");
    });
    naChamada();

    expect(useVoiceStore.getState().perdeuOHost()).toBe(true);

    const s = useVoiceStore.getState();
    expect(s.stage).toBe("reconnecting");
    expect(s.motivoDaFalha).toBeNull();
    // A sessão de antes não existe mais: na grade, só quem está voltando.
    expect(s.participants.map((x) => x.identityId)).toEqual([EU]);
    expect(p.sair).toHaveBeenCalledTimes(1);
    expect(p.entrar).toHaveBeenCalledTimes(1);
    await assentar();
    // O host ainda não voltou: a espera continua, sem banner de falha.
    expect(useVoiceStore.getState().stage).toBe("reconnecting");
  });

  it("o host volta (`online` da mesma comunidade): a chamada tenta de novo e sai da espera", async () => {
    let hostDeVolta = false;
    const p = porta(async () => {
      if (!hostDeVolta) throw erro("E_HOST_UNAVAILABLE");
    });
    naChamada();
    useVoiceStore.getState().perdeuOHost();
    await assentar();

    // Outro estado, ou outra comunidade: nada.
    voltarSeOHostVoltou({ communityId: COMUNIDADE, status: "reconnecting" });
    voltarSeOHostVoltou({ communityId: "outra", status: "online" });
    expect(p.entrar).toHaveBeenCalledTimes(1);

    hostDeVolta = true;
    voltarSeOHostVoltou({ communityId: COMUNIDADE, status: "online" });
    expect(p.entrar).toHaveBeenCalledTimes(2);
    await assentar();
    expect(useVoiceStore.getState().stage).toBe("connecting");
  });

  it("o host voltar enquanto uma tentativa ainda está a caminho não deixa a chamada parada", async () => {
    const pendentes: Array<{ resolve: () => void; reject: (e: unknown) => void }> = [];
    const p = porta(
      () =>
        new Promise<void>((resolve, reject) => {
          pendentes.push({ resolve, reject });
        }),
    );
    naChamada();
    useVoiceStore.getState().perdeuOHost();
    expect(p.entrar).toHaveBeenCalledTimes(1);

    // "online" chega com a primeira tentativa ainda em voo — e ela falha passageira depois.
    voltarSeOHostVoltou({ communityId: COMUNIDADE, status: "online" });
    expect(p.entrar).toHaveBeenCalledTimes(1);
    pendentes[0]!.reject(erro("E_HOST_UNAVAILABLE"));
    await assentar();
    expect(p.entrar).toHaveBeenCalledTimes(2);
    pendentes[1]!.resolve();
    await assentar();
    expect(useVoiceStore.getState().stage).toBe("connecting");
  });

  it("recusa nomeada encerra a espera com o motivo — tentar de novo não a muda", async () => {
    porta(async () => {
      throw erro("E_CHANNEL_NOT_FOUND");
    });
    naChamada();
    useVoiceStore.getState().perdeuOHost();
    await assentar();
    const s = useVoiceStore.getState();
    expect(s.stage).toBe("failed");
    expect(s.motivoDaFalha).toBe("Este canal não existe mais.");
  });

  it("um par que conecta durante a volta tira a chamada de `reconnecting`", async () => {
    porta(() => new Promise<void>(() => {}));
    naChamada();
    useVoiceStore.getState().perdeuOHost();
    useVoiceStore.getState().aplicarEstadoDoPar(OUTRA, "ok");
    expect(useVoiceStore.getState().stage).toBe("connected");
  });

  it("sair durante a espera é sair: o host voltando depois não traz a chamada de volta", async () => {
    const p = porta(async () => {
      throw erro("E_HOST_UNAVAILABLE");
    });
    naChamada();
    useVoiceStore.getState().perdeuOHost();
    await assentar();
    useVoiceStore.getState().leave();

    voltarSeOHostVoltou({ communityId: COMUNIDADE, status: "online" });
    reentrarVozSePreciso({ tipo: "epoch", epoch: 2 });
    expect(p.entrar).toHaveBeenCalledTimes(1);
    expect(useVoiceStore.getState().channelId).toBeNull();
  });

  it("fora de chamada, ou com a chamada já encerrada pelo host, não há o que reconectar", () => {
    porta(async () => undefined);
    expect(useVoiceStore.getState().perdeuOHost()).toBe(false);

    naChamada({
      stage: "failed",
      motivoDaFalha: "O canal desta chamada foi excluído.",
      semChamada: { por: "encerramento", adiantaTentar: false },
    });
    expect(useVoiceStore.getState().perdeuOHost()).toBe(false);
    expect(useVoiceStore.getState().motivoDaFalha).toBe("O canal desta chamada foi excluído.");
  });

  it("qualquer resync é ocasião de tentar quando a chamada espera — é a rede do evento perdido", async () => {
    const p = porta(async () => {
      throw erro("E_HOST_UNAVAILABLE");
    });
    naChamada();
    useVoiceStore.getState().perdeuOHost();
    await assentar();
    reentrarVozSePreciso({ tipo: "stale", topic: "host.statusChanged", dropped: 2 });
    expect(p.entrar).toHaveBeenCalledTimes(2);
  });
});

describe("B48 — o lugar na fila que a queda levou", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useVoiceStore.getState().leave();
  });

  const fila = (turn: string | null, items: string[] = []) => ({
    channelId: CANAL,
    open: true,
    items: items.map((keyHex) => ({ keyHex, queuedAt: 1 })),
    turn: turn === null ? null : { keyHex: turn, endsAt: 2 },
  });

  it("quem tinha a vez e voltou sem ela lê por quê", async () => {
    porta(async () => undefined);
    naChamada({ fila: fila(EU, [OUTRA]) });
    useVoiceStore.getState().perdeuOHost();
    // A fila desenhada era da sessão que morreu.
    expect(useVoiceStore.getState().fila).toBeNull();
    expect(useVoiceStore.getState().avisoDaFila).toBeNull();

    // A reconsulta da entrada traz a fila de agora: vazia, o host recomeçou.
    useVoiceStore.getState().aplicarFila(fila(null));
    expect(useVoiceStore.getState().avisoDaFila).toBe(AVISO_DE_LUGAR_PERDIDO);

    // Voltar para a fila apaga a frase.
    useVoiceStore.getState().aplicarFila(fila(EU));
    expect(useVoiceStore.getState().avisoDaFila).toBeNull();
  });

  it("quem esperava a vez também lê; quem não estava na fila, não", () => {
    porta(async () => undefined);
    naChamada({ fila: fila(OUTRA, [EU]) });
    useVoiceStore.getState().perdeuOHost();
    useVoiceStore.getState().aplicarFila(fila(null));
    expect(useVoiceStore.getState().avisoDaFila).toBe(AVISO_DE_LUGAR_PERDIDO);

    useVoiceStore.getState().leave();
    naChamada({ fila: fila(OUTRA) });
    useVoiceStore.getState().perdeuOHost();
    useVoiceStore.getState().aplicarFila(fila(null));
    expect(useVoiceStore.getState().avisoDaFila).toBeNull();
  });

  it("refazer a chamada contra um host que manteve a sessão devolve o lugar — e aí não há aviso", () => {
    porta(async () => undefined);
    naChamada({ fila: fila(OUTRA, [EU]) });
    // "Tentar novamente" ou o epoch de B43: a mesma limpeza da fila desenhada.
    useVoiceStore.getState().retryJoin();
    expect(useVoiceStore.getState().fila).toBeNull();
    useVoiceStore.getState().aplicarFila(fila(OUTRA, [EU]));
    expect(useVoiceStore.getState().avisoDaFila).toBeNull();
    expect(useVoiceStore.getState().lugarNaFilaAntes).toBe(false);
  });

  it("entrar em outra chamada esquece o aviso da anterior", () => {
    porta(async () => undefined);
    naChamada({ fila: fila(EU) });
    useVoiceStore.getState().perdeuOHost();
    useVoiceStore.getState().aplicarFila(fila(null));
    expect(useVoiceStore.getState().avisoDaFila).toBe(AVISO_DE_LUGAR_PERDIDO);
    useVoiceStore.getState().join({ id: "ch-2", communityId: COMUNIDADE, name: "outra", type: "voice", categoryId: "x" } as never, EU);
    expect(useVoiceStore.getState().avisoDaFila).toBeNull();
    expect(useVoiceStore.getState().lugarNaFilaAntes).toBe(false);
  });
});
