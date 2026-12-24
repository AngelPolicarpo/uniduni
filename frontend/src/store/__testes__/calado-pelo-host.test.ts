/**
 * §17.4 e §17.5 item 5 — os dois mudos. O que a pessoa escolheu cala a captura dela; o que o host
 * impôs (a vez no karaokê, alguém que administra) corta tudo o que sai, música incluída.
 *
 * O host aqui é de mentira e faz o que `core/src/l2/voiceCoordinator/host.ts` faz: guarda um
 * `muted` só, publica o roster quando ele muda, e recusa `muted: false` de quem não tem a vez.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSettingsStore } from "../settingsStore";
import { useVoiceStore, type PortaDeMalha } from "../voiceStore";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CANAL = { id: "palco", communityId: "c1", name: "Karaokê", type: "voice" as const, categoryId: "cat-1" };

const voz = () => useVoiceStore.getState();
const eu = () => voz().participants.find((p) => p.identityId === EU);

function comHost() {
  const host = { muted: false, vez: true };
  const trilha = { proprio: false, imposto: false };
  const publicar = () => voz().aplicarRoster([{ keyHex: EU, muted: host.muted }, { keyHex: BIA }]);
  voz().configurarVoz({
    entrar: vi.fn(async () => undefined),
    sair: vi.fn(async () => undefined),
    mudarSelf: (patch: { muted?: boolean }) => {
      if (patch.muted === false && host.muted && !host.vez) return voz().caladoPeloHost();
      if (patch.muted !== undefined) host.muted = patch.muted;
      publicar();
    },
    definirMudo: (m: boolean) => void (trilha.proprio = m),
    definirMudoImpositivo: (m: boolean) => void (trilha.imposto = m),
    definirSurdo: vi.fn(),
    definirVolume: vi.fn(),
    definirMusica: vi.fn(async () => ({ erro: null })),
    definirVolumeMusica: vi.fn(),
    fluxosParaGravacao: () => [],
  } as unknown as PortaDeMalha);
  voz().join(CANAL as never, EU);
  return {
    host,
    publicar,
    /** `imporTurno`: a vez troca o `muted` e só publica quando ele muda. */
    darVez(sim: boolean) {
      host.vez = sim;
      if (host.muted === !sim) return;
      host.muted = !sim;
      publicar();
    },
    /** O que chega às outras pessoas. */
    sai: () => ({
      voz: !trilha.proprio && !trilha.imposto,
      musica: voz().musicaAtiva && !trilha.imposto,
    }),
  };
}

beforeEach(() => useVoiceStore.setState({ musicaMutarMic: true }));
afterEach(() => {
  voz().leave();
  voz().configurarVoz(null);
  useSettingsStore.setState({ pttAtivo: false });
  useVoiceStore.setState({ selfMuted: false, selfDeafened: false });
});

describe("a música obedece a quem cala (§17.5 item 5)", () => {
  it("a vez passa, e a música de quem cantava para de sair", async () => {
    const { sai, darVez } = comHost();
    await voz().toggleMusica();
    expect(sai()).toEqual({ voz: false, musica: true });
    darVez(false);
    expect(sai()).toEqual({ voz: false, musica: false });
    darVez(true);
    expect(sai()).toEqual({ voz: false, musica: true });
  });

  it("quem administra silencia quem toca, mesmo com o microfone já fechado", async () => {
    const { host, publicar, sai } = comHost();
    voz().toggleMute();
    await voz().toggleMusica();
    expect(sai().musica).toBe(true);
    host.muted = true;
    publicar();
    expect(sai().musica).toBe(false);
    // É conselho (L-12): quem foi silenciado pode voltar.
    voz().toggleMute();
    expect(sai()).toEqual({ voz: true, musica: true });
  });

  it("com música, o mudo próprio não chega ao host; sem ela, chega", async () => {
    const { host } = comHost();
    voz().toggleMute();
    expect(host.muted).toBe(true);
    await voz().toggleMusica();
    expect(host.muted).toBe(false);
    voz().toggleDeafen();
    expect(host.muted).toBe(false);
    voz().toggleDeafen();
    await voz().toggleMusica();
    expect(voz().selfMuted).toBe(true);
    expect(host.muted).toBe(true);
  });

  it("ligar a música não desfaz o silêncio que alguém pôs", async () => {
    const { host, publicar, sai } = comHost();
    host.muted = true;
    publicar();
    await voz().toggleMusica();
    expect(host.muted).toBe(true);
    expect(sai()).toEqual({ voz: false, musica: false });
    expect(eu()?.muted).toBe(true);
  });
});

describe("fora da vez, nada abre o microfone (§16.4)", () => {
  it('a tecla de "Apertar para falar" não sai, e volta a sair quando a vez chega', () => {
    useSettingsStore.setState({ pttAtivo: true });
    const { host, sai, darVez } = comHost();
    // A resposta da entrada já diz que o host calou quem chegou fora da vez.
    Object.assign(host, { vez: false, muted: true });
    voz().caladoPeloHost();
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
  });

  it("a recusa do host fecha de novo quem tentou abrir", () => {
    const { host, sai } = comHost();
    voz().toggleMute();
    // A vez passou sem roster: o `muted` do host já era `true`, por escolha da pessoa.
    host.vez = false;
    voz().toggleMute();
    expect(sai().voz).toBe(false);
    expect(eu()?.muted).toBe(true);
  });

  it("o mudo próprio que o host repete não vira imposição", () => {
    const { sai, publicar } = comHost();
    voz().toggleMute();
    publicar();
    voz().toggleMute();
    expect(sai().voz).toBe(true);
    expect(eu()?.muted).toBe(false);
  });

  it("quem ganha a vez com o microfone fechado por escolha não aparece aberto para os outros", () => {
    const { host, sai, darVez } = comHost();
    darVez(false);
    useVoiceStore.setState({ selfMuted: true });
    darVez(true);
    expect(eu()?.muted).toBe(true);
    expect(host.muted).toBe(true);
    voz().toggleMute();
    expect(host.muted).toBe(false);
    expect(sai().voz).toBe(true);
  });

  it("e a chamada seguinte nasce sem a imposição desta", () => {
    comHost();
    voz().caladoPeloHost();
    voz().join({ ...CANAL, id: "sala" } as never, EU);
    expect(eu()?.muted).toBe(false);
  });
});
