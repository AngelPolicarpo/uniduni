/**
 * §17.4 e §17.5 item 5 — os dois mudos. O que a pessoa escolheu cala a voz dela; o que a sala não
 * ouve (fora da vez no karaokê, ou calada por quem modera) corta tudo o que sai, música incluída.
 *
 * A sala aqui é de mentira e faz o que `core/src/l2/sala` faz: guarda o mudo que cada um contou, junta
 * a ele a vez e o silêncio de quem modera, e diz na linha de cada um por que ele não é ouvido. Contar
 * que abri o microfone desfaz o silêncio de quem modera, e não me dá a vez.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSettingsStore } from "../settingsStore";
import { useToastStore } from "../toastStore";
import { useVoiceStore, type PortaDeMalha } from "../voiceStore";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CANAL = { id: "palco", communityId: "c1", name: "Karaokê", type: "voice" as const, categoryId: "cat-1" };

const voz = () => useVoiceStore.getState();
const eu = () => voz().participants.find((p) => p.identityId === EU);
const aviso = vi.fn();

function comSala() {
  const sala = { mudo: false, vez: true, calado: false };
  const trilha = { proprio: false, imposto: false };
  const publica = () =>
    voz().aplicarRoster([
      {
        keyHex: EU,
        muted: sala.mudo || !sala.vez || sala.calado,
        ...(sala.vez ? {} : { semVez: true as const }),
        ...(sala.calado ? { calado: true as const } : {}),
      },
      { keyHex: BIA },
    ]);
  voz().configurarVoz({
    entrar: vi.fn(async () => undefined),
    sair: vi.fn(async () => undefined),
    mudarSelf: (patch: { muted?: boolean }) => {
      if (patch.muted === undefined) return;
      sala.mudo = patch.muted;
      if (!patch.muted) sala.calado = false;
      publica();
    },
    definirMudo: (m: boolean) => void (trilha.proprio = m),
    definirMudoImpositivo: (m: boolean) => void (trilha.imposto = m),
    definirSurdo: vi.fn(),
    definirMusica: vi.fn(async () => ({ erro: null })),
    definirVolumeMusica: vi.fn(),
    fluxosParaGravacao: () => [],
  } as unknown as PortaDeMalha);
  voz().join(CANAL as never, EU);
  publica();
  return {
    sala,
    publica,
    darVez(sim: boolean) {
      sala.vez = sim;
      publica();
    },
    calar() {
      sala.calado = true;
      publica();
    },
    /** O que chega às outras pessoas. */
    sai: () => ({
      voz: !trilha.proprio && !trilha.imposto,
      musica: voz().musicaAtiva && !trilha.imposto,
    }),
  };
}

beforeEach(() => {
  aviso.mockClear();
  useToastStore.setState({ showToast: aviso });
  useVoiceStore.setState({ musicaMutarMic: true });
});
afterEach(() => {
  voz().leave();
  voz().configurarVoz(null);
  useSettingsStore.setState({ pttAtivo: false });
  useVoiceStore.setState({ selfMuted: false, selfDeafened: false });
});

describe("a música obedece a quem cala (§17.5 item 5)", () => {
  it("a vez passa, e a música de quem cantava para de sair", async () => {
    const { sai, darVez } = comSala();
    await voz().toggleMusica();
    expect(sai()).toEqual({ voz: false, musica: true });
    darVez(false);
    expect(sai()).toEqual({ voz: false, musica: false });
    darVez(true);
    expect(sai()).toEqual({ voz: false, musica: true });
  });

  it("quem modera cala quem toca, mesmo com o microfone já fechado; e quem foi calado pode voltar", async () => {
    const { calar, sai } = comSala();
    voz().toggleMute();
    await voz().toggleMusica();
    expect(sai().musica).toBe(true);
    calar();
    expect(sai().musica).toBe(false);
    voz().toggleMute();
    expect(sai()).toEqual({ voz: true, musica: true });
  });

  it("com música, o mudo próprio não é contado à sala; sem ela, é", async () => {
    const { sala } = comSala();
    voz().toggleMute();
    expect(sala.mudo).toBe(true);
    await voz().toggleMusica();
    expect(sala.mudo).toBe(false);
    voz().toggleDeafen();
    expect(sala.mudo).toBe(false);
    voz().toggleDeafen();
    await voz().toggleMusica();
    expect(voz().selfMuted).toBe(true);
    expect(sala.mudo).toBe(true);
  });

  it("ligar a música não desfaz o silêncio que alguém pôs", async () => {
    const { sala, calar, sai } = comSala();
    calar();
    await voz().toggleMusica();
    expect(sala.calado).toBe(true);
    expect(sai()).toEqual({ voz: false, musica: false });
    expect(eu()?.muted).toBe(true);
  });
});

describe("calada por quem modera", () => {
  it("a pessoa fica sabendo, uma vez só", () => {
    const { calar, publica, sai } = comSala();
    calar();
    publica();
    expect(sai().voz).toBe(false);
    expect(eu()?.muted).toBe(true);
    expect(aviso).toHaveBeenCalledOnce();
    expect(aviso.mock.calls[0]![0]).toMatch(/fechou o seu microfone/);
  });

  it("quem abre é o botão, e não a tecla de falar", () => {
    useSettingsStore.setState({ pttAtivo: true });
    const { sala, calar, sai } = comSala();
    calar();
    voz().aplicarPTT(true);
    expect(sala.calado).toBe(true);
    expect(sai().voz).toBe(false);
    voz().aplicarPTT(false);

    useSettingsStore.setState({ pttAtivo: false });
    voz().toggleMute();
    expect(sala.calado).toBe(false);
    expect(sai().voz).toBe(true);
    expect(eu()?.muted).toBe(false);
  });
});

describe("fora da vez, nada abre o microfone (§16.4)", () => {
  it('a tecla de "Apertar para falar" não sai, e volta a sair quando a vez chega', () => {
    useSettingsStore.setState({ pttAtivo: true });
    const { sai, darVez } = comSala();
    darVez(false);
    voz().aplicarPTT(true);
    expect(sai().voz).toBe(false);
    expect(eu()?.muted).toBe(true);
    voz().aplicarPTT(false);
    voz().aplicarPTT(true);
    expect(sai().voz).toBe(false);
    darVez(true);
    expect(sai().voz).toBe(true);
    voz().aplicarPTT(false);
    expect(sai().voz).toBe(false);
    // Não é silêncio de quem modera: não há o que avisar.
    expect(aviso).not.toHaveBeenCalled();
  });

  it("o botão também não abre: a sala continua sem ouvir", () => {
    const { sai, darVez } = comSala();
    darVez(false);
    voz().toggleMute();
    expect(sai().voz).toBe(false);
    expect(eu()?.muted).toBe(true);
  });

  it("o mudo próprio que a sala repete não vira imposição", () => {
    const { sai, publica } = comSala();
    voz().toggleMute();
    publica();
    voz().toggleMute();
    expect(sai().voz).toBe(true);
    expect(eu()?.muted).toBe(false);
  });

  it("quem ganha a vez com o microfone fechado por escolha não aparece aberto para os outros", () => {
    const { sala, sai, darVez } = comSala();
    darVez(false);
    useVoiceStore.setState({ selfMuted: true });
    darVez(true);
    expect(eu()?.muted).toBe(true);
    expect(sala.mudo).toBe(true);
    voz().toggleMute();
    expect(sala.mudo).toBe(false);
    expect(sai().voz).toBe(true);
  });

  it("e a chamada seguinte nasce sem a imposição desta", () => {
    const { darVez } = comSala();
    darVez(false);
    voz().join({ ...CANAL, id: "sala" } as never, EU);
    expect(eu()?.muted).toBe(false);
    expect(voz()).toMatchObject({ mudoImposto: false, calado: false });
  });
});

describe("sem microfone nenhum, a pessoa é contada como muda", () => {
  it("quando ele cai, quando volta, e com a música no lugar dele", async () => {
    const { sala } = comSala();
    voz().microfoneCaiu("O microfone parou de responder.");
    expect(sala.mudo).toBe(true);
    // Com música sai som daqui: um silêncio não precisa de explicação.
    await voz().toggleMusica();
    expect(sala.mudo).toBe(false);
    await voz().toggleMusica();
    expect(sala.mudo).toBe(true);
    voz().microfoneCaiu(null);
    expect(sala.mudo).toBe(false);
  });

  it("quem já estava mudo não conta de novo, e continua mudo quando ele volta", () => {
    const { sala } = comSala();
    voz().toggleMute();
    voz().microfoneCaiu("O microfone parou de responder.");
    voz().microfoneCaiu(null);
    expect(sala.mudo).toBe(true);
  });
});
