/**
 * A vida de uma chamada no estado que a tela lê (§9 2.3, §11 B7 e §15.2): quando ela está de pé, o que fica na tela quando
 * acaba, como está a ligação com cada pessoa, e o que volta sozinho depois de o núcleo reiniciar.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AVISO_DE_LUGAR_PERDIDO, useVoiceStore, type FilaDaSala, type PortaDeMalha } from "../voiceStore";
import { reentrarVozSePreciso } from "../../live/vozDaSala";
import type { MotivoResync } from "../../live/sessao";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CANAL = { id: "ch-voz", communityId: "c1", name: "sala", type: "voice", categoryId: "cat" };
const OUTRO_CANAL = { ...CANAL, id: "ch-2" };
const voz = () => useVoiceStore.getState();
const daBia = () => voz().participants.find((p) => p.identityId.toLowerCase() === BIA)?.connectionToMe;
/** A lista da sala, comigo e com quem mais houver. */
const naSala = (...outros: Array<string | { keyHex: string; semSinal?: true }>) =>
  voz().aplicarRoster([{ keyHex: EU }, ...outros.map((o) => (typeof o === "string" ? { keyHex: o } : o))]);

let entrar: ReturnType<typeof vi.fn<PortaDeMalha["entrar"]>>;
let sair: ReturnType<typeof vi.fn<PortaDeMalha["sair"]>>;

beforeEach(() => {
  entrar = vi.fn(async () => undefined);
  sair = vi.fn(async () => undefined);
  voz().configurarCamera(null);
  voz().configurarTela(null);
  voz().configurarVoz(null);
  voz().leave();
  voz().configurarVoz({
    entrar, sair, mudarSelf: vi.fn(), definirMudo: vi.fn(), definirSurdo: vi.fn(), definirMudoImpositivo: vi.fn(),
    definirMusica: vi.fn(async () => ({ erro: null })), definirVolumeMusica: vi.fn(), mutarParticipante: vi.fn(async () => undefined),
    fluxosParaGravacao: () => [],
  });
  voz().join(CANAL as never, EU);
});

describe("quando a chamada está de pé", () => {
  it("sozinha na sala, já está: não há com quem conectar", () => {
    expect(voz().stage).toBe("connecting");
    naSala();
    expect(voz().stage).toBe("connected");
  });

  it("quem sumiu há pouco não conta como companhia", () => {
    naSala({ keyHex: BIA, semSinal: true });
    expect(voz().stage).toBe("connected");
  });

  it("com mais alguém, continua conectando até a primeira ligação", () => {
    naSala(BIA);
    expect(voz().stage).toBe("connecting");
    voz().aplicarEstadoDoPar(BIA, "ok");
    expect(voz().stage).toBe("connected");
  });

  it("a ligação que chega depois do prazo ainda vale", () => {
    naSala(BIA);
    voz().falhouAoConectar("Ninguém da chamada respondeu ainda.");
    expect(voz()).toMatchObject({ stage: "failed", motivoDaFalha: "Ninguém da chamada respondeu ainda.", semChamada: null });
    voz().aplicarEstadoDoPar(BIA, "ok");
    expect(voz()).toMatchObject({ stage: "connected", motivoDaFalha: null });
  });

  it("ficar sozinha depois de uma falha apaga o motivo: não há mais com quem falhar", () => {
    naSala(BIA);
    voz().falhouAoConectar("Ninguém da chamada respondeu ainda.");
    naSala();
    expect(voz()).toMatchObject({ stage: "connected", motivoDaFalha: null });
  });
});

describe("quando ela acaba com a pessoa dentro", () => {
  const MOTIVO = "O canal desta chamada foi excluído.";

  it("fica a tela dela, com o motivo e mais nada; o microfone, a câmera e a tela são soltos", () => {
    const camera = { ligar: vi.fn(), desligar: vi.fn(async () => undefined) };
    const tela = { parar: vi.fn(async () => undefined) };
    voz().configurarCamera(camera);
    voz().configurarTela(tela as never);
    naSala(BIA);
    voz().encerrada(MOTIVO);
    expect(voz()).toMatchObject({
      stage: "failed", motivoDaFalha: MOTIVO, semChamada: { por: "encerramento", adiantaTentar: false },
      channelId: CANAL.id, expanded: true, participants: [], shares: [],
    });
    for (const f of [sair, camera.desligar, tela.parar]) expect(f).toHaveBeenCalledOnce();
  });

  it("o primeiro motivo vale: outro aviso do mesmo fim não o troca", () => {
    voz().encerrada(MOTIVO);
    voz().encerrada("A chamada de voz foi encerrada.", true);
    expect(voz()).toMatchObject({ motivoDaFalha: MOTIVO, semChamada: { adiantaTentar: false } });
  });

  it("nem a lista atrasada, nem uma ligação que ainda responde, nem o prazo dela a ressuscitam", () => {
    voz().encerrada(MOTIVO);
    naSala(BIA);
    voz().aplicarRoster([]);
    voz().aplicarEstadoDoPar(BIA, "ok");
    voz().falhouAoConectar("Ninguém da chamada respondeu ainda.");
    expect(voz()).toMatchObject({ stage: "failed", motivoDaFalha: MOTIVO, participants: [] });
  });

  it("depois de sair, não há o que encerrar", () => {
    voz().leave();
    voz().encerrada(MOTIVO);
    expect(voz()).toMatchObject({ channelId: null, motivoDaFalha: null, semChamada: null });
  });
});

describe("recolher a grade", () => {
  it.each([
    // Não há chamada para levar ao painel, e quem pediu para entrar já leu por quê.
    ["uma recusa", "recusa", true],
    ["uma entrada que falhou", "falha", true],
    ["um encerramento, que chega sem ninguém pedir", "encerramento", false],
  ] as const)("sobre %s", (_o, por, fecha) => {
    useVoiceStore.setState({ stage: "failed", motivoDaFalha: "x", semChamada: { por, adiantaTentar: false } });
    voz().setExpanded(false);
    expect([voz().channelId === null, voz().expanded]).toEqual([fecha, false]);
  });

  it("com a chamada de pé, ela continua no painel", () => {
    naSala();
    voz().setExpanded(false);
    expect(voz()).toMatchObject({ stage: "connected", channelId: CANAL.id, expanded: false });
    expect(sair).not.toHaveBeenCalled();
  });
});

describe("a ligação com cada pessoa", () => {
  it("quem está na sala e ainda não ligou aparece conectando, e não calado", () => {
    naSala();
    naSala(BIA);
    expect(daBia()).toBe("connecting");
  });

  it("a que abre antes de a pessoa aparecer na lista não se perde", () => {
    voz().aplicarEstadoDoPar(BIA, "ok");
    naSala(BIA);
    expect(daBia()).toBe("ok");
  });

  it("a mesma chave em maiúsculas é a mesma pessoa", () => {
    naSala(BIA.toUpperCase());
    voz().aplicarEstadoDoPar(BIA, "failed");
    expect(daBia()).toBe("failed");
  });

  it.each([
    ["saindo e entrando", () => { voz().leave(); voz().join(OUTRO_CANAL as never, EU); }],
    ["trocando de canal direto", () => voz().join(OUTRO_CANAL as never, EU)],
    ["refazendo a chamada", () => voz().retryJoin()],
  ])("a chamada seguinte não herda a falha da anterior, %s", (_como, muda) => {
    naSala(BIA);
    voz().aplicarEstadoDoPar(BIA, "failed");
    muda();
    // As ligações velhas fecham só aqui, quando a malha larga a chamada de antes.
    voz().aplicarEstadoDoPar(BIA, null);
    naSala(BIA);
    expect(daBia()).toBe("connecting");
  });
});

describe("o núcleo reiniciou no meio da chamada (§15.2)", () => {
  const EPOCH: MotivoResync = { tipo: "epoch", epoch: 2 };
  beforeEach(() => entrar.mockClear());

  it("a mesma sala é pedida de novo, e a lista recomeça com quem volta", () => {
    naSala(BIA);
    voz().aplicarEstadoDoPar(BIA, "ok");
    reentrarVozSePreciso(EPOCH);
    expect(entrar).toHaveBeenCalledExactlyOnceWith({ communityId: "c1", channelId: CANAL.id, localId: EU });
    expect(voz().stage).toBe("connecting");
    expect(voz().participants.map((p) => p.identityId)).toEqual([EU]);
  });

  it.each<[string, MotivoResync]>([
    ["um aviso que se perdeu", { tipo: "stale", topic: "voice.roster", dropped: 3 }],
    ["a tela recarregada", { tipo: "recarregar" }],
  ])("%s não derruba a chamada de quem está nela", (_o, motivo) => {
    naSala(BIA);
    reentrarVozSePreciso(motivo);
    expect(entrar).not.toHaveBeenCalled();
  });

  it("fora de chamada, nada é pedido", () => {
    voz().leave();
    reentrarVozSePreciso(EPOCH);
    expect(entrar).not.toHaveBeenCalled();
  });

  it.each([
    ["encerramento", 0],
    ["recusa", 0],
    // A resposta não veio: com o núcleo novo, ela pode vir.
    ["falha", 1],
  ] as const)("com a tela de %s, volta %i vez", (por, vezes) => {
    useVoiceStore.setState({ stage: "failed", motivoDaFalha: "x", semChamada: { por, adiantaTentar: true } });
    reentrarVozSePreciso(EPOCH);
    expect(entrar).toHaveBeenCalledTimes(vezes);
    expect(voz().stage).toBe(vezes === 0 ? "failed" : "connecting");
  });
});

describe("o lugar na fila do karaokê que se perdeu com a chamada (§16.4)", () => {
  const fila = (vez: string | null, espera: string[] = []): FilaDaSala => ({
    channelId: CANAL.id, open: true, items: espera.map((keyHex) => ({ keyHex, queuedAt: 1 })),
    turn: vez === null ? null : { keyHex: vez, endsAt: 2 },
  });

  it.each([
    ["tinha a vez", fila(EU, [BIA])],
    ["esperava por ela", fila(BIA, [EU])],
  ])("quem %s e voltou sem lugar lê por quê, até voltar à fila", (_o, antes) => {
    voz().aplicarFila(antes);
    voz().retryJoin();
    expect(voz()).toMatchObject({ fila: null, avisoDaFila: null });
    voz().aplicarFila(fila(null));
    expect(voz().avisoDaFila).toBe(AVISO_DE_LUGAR_PERDIDO);
    // A sala publica a fila de novo por outros motivos: o aviso espera a pessoa.
    voz().aplicarFila(fila(BIA));
    expect(voz().avisoDaFila).toBe(AVISO_DE_LUGAR_PERDIDO);
    voz().aplicarFila(fila(BIA, [EU]));
    expect(voz().avisoDaFila).toBeNull();
  });

  it.each([
    ["não estava na fila", fila(BIA), fila(null)],
    ["voltou com o lugar guardado", fila(BIA, [EU]), fila(BIA, [EU])],
  ])("quem %s não lê nada", (_o, antes, depois) => {
    voz().aplicarFila(antes);
    voz().retryJoin();
    voz().aplicarFila(depois);
    expect(voz()).toMatchObject({ avisoDaFila: null, lugarNaFilaAntes: false });
  });

  it("caindo duas vezes seguidas, o lugar de antes da primeira ainda conta", () => {
    voz().aplicarFila(fila(EU));
    voz().retryJoin();
    voz().retryJoin();
    voz().aplicarFila(fila(null));
    expect(voz().avisoDaFila).toBe(AVISO_DE_LUGAR_PERDIDO);
  });

  it("entrar noutra sala esquece o aviso", () => {
    voz().aplicarFila(fila(EU));
    voz().retryJoin();
    voz().aplicarFila(fila(null));
    voz().join(OUTRO_CANAL as never, EU);
    expect(voz()).toMatchObject({ avisoDaFila: null, lugarNaFilaAntes: false });
  });
});
