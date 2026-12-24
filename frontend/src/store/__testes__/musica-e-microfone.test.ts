/**
 * §17.5 (US-02) — "Microfone mudo enquanto toca" vale enquanto toca. O microfone ficava fechado
 * depois da música, e a pessoa falava para ninguém.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSettingsStore } from "../settingsStore";
import { useVoiceStore, type PortaDeMalha } from "../voiceStore";

const EU = "aa".repeat(32);
const CANAL = { id: "sala", communityId: "c1", name: "Sala", type: "voice" as const, categoryId: "cat-1" };
const OUTRO = { ...CANAL, id: "outra" };

const voz = () => useVoiceStore.getState();
const eu = () => voz().participants.find((p) => p.identityId === EU);
/** O microfone como a pessoa o vê e como ele sai: os dois têm de concordar. */
const aberto = () => {
  expect(eu()?.muted ?? voz().selfMuted).toBe(voz().selfMuted);
  return !voz().selfMuted;
};

let ordem: string[];
let malha: { mudarSelf: ReturnType<typeof vi.fn>; definirMusica: ReturnType<typeof vi.fn> };

beforeEach(async () => {
  ordem = [];
  malha = {
    mudarSelf: vi.fn(),
    definirMusica: vi.fn(async (ligada: boolean) => {
      ordem.push(ligada ? "toca" : "para");
      return { erro: null };
    }),
  };
  voz().configurarVoz({
    ...malha,
    entrar: vi.fn(async () => void ordem.push("entra")),
    sair: vi.fn(async () => void ordem.push("sai")),
    definirMudo: (m: boolean) => void ordem.push(m ? "fecha" : "abre"),
    definirSurdo: vi.fn(),
    definirVolume: vi.fn(),
    definirVolumeMusica: vi.fn(),
    fluxosParaGravacao: () => [],
  } as unknown as PortaDeMalha);
  useVoiceStore.setState({ musicaMutarMic: true });
  voz().join(CANAL as never, EU);
});
afterEach(() => {
  voz().leave();
  voz().configurarVoz(null);
  useSettingsStore.setState({ pttAtivo: false });
  useVoiceStore.setState({ selfMuted: false, selfDeafened: false, mudoAntesDeEnsurdecer: false, musicaMutarMic: true });
});

/** A música tocando, com o microfone que ela fechou. */
async function tocar() {
  await voz().toggleMusica();
  expect(voz().musicaAtiva).toBe(true);
  expect(aberto()).toBe(false);
  ordem = [];
}

describe("a música acaba, e o microfone volta", () => {
  it("no botão, depois de a música sair do ar", async () => {
    await tocar();
    await voz().toggleMusica();
    expect(aberto()).toBe(true);
    expect(ordem).toEqual(["para", "abre"]);
  });

  it("ao desmarcar a opção com ela tocando; marcar de novo volta a calar", async () => {
    await tocar();
    voz().definirMusicaMutarMic(false);
    expect(aberto()).toBe(true);
    voz().definirMusicaMutarMic(true);
    expect(aberto()).toBe(false);
    await voz().toggleMusica();
    expect(aberto()).toBe(true);
    expect(ordem).toEqual(["abre", "fecha", "para", "abre"]);
  });

  it.each([
    ["sair da chamada", () => voz().leave()],
    ["trocar de canal", () => voz().join(OUTRO as never, EU)],
    ["Tentar novamente", () => voz().retryJoin()],
    ["queda do host", () => void voz().perdeuOHost()],
    ["encerramento com motivo", () => voz().encerradaPeloHost("O canal desta chamada foi excluído.")],
    ["encerramento limpo", () => voz().encerradaPeloHost()],
  ])("%s", async (_nome, acabar) => {
    await tocar();
    acabar();
    expect(voz().musicaAtiva).toBe(false);
    expect(aberto()).toBe(true);
    // Quem abre é a chamada nova, quando a malha já largou esta: aberto daqui, ele ainda saía nela.
    expect(ordem).not.toContain("abre");
  });

  it("quando o sistema encerra a captura, dizendo que o microfone voltou", async () => {
    await tocar();
    voz().musicaCaiu();
    expect(malha.definirMusica).toHaveBeenLastCalledWith(false);
    expect(voz().musicaAtiva).toBe(false);
    expect(aberto()).toBe(true);
    expect(voz().musicaErro).toBe(
      "A música parou: o sistema encerrou a captura do som. Seu microfone está aberto de novo.",
    );
  });

  it("e o host não é avisado de um mudo que nunca soube", async () => {
    await tocar();
    await voz().toggleMusica();
    // `muted: false` daqui desfaria o silêncio que alguém tivesse posto.
    expect(malha.mudarSelf.mock.calls.some(([p]) => "muted" in (p as object))).toBe(false);
  });
});

describe("o que a pessoa escolheu vale mais", () => {
  it("quem já estava mudo continua mudo", async () => {
    voz().toggleMute();
    await voz().toggleMusica();
    await voz().toggleMusica();
    expect(aberto()).toBe(false);
    expect(malha.mudarSelf).toHaveBeenLastCalledWith({ muted: true });
  });

  it("quem abriu e fechou o microfone durante a música o encontra fechado", async () => {
    await tocar();
    voz().toggleMute();
    expect(aberto()).toBe(true);
    voz().toggleMute();
    await voz().toggleMusica();
    expect(aberto()).toBe(false);
  });

  it("quando o sistema encerra a captura de quem já estava mudo, a frase não fala do microfone", async () => {
    voz().toggleMute();
    await voz().toggleMusica();
    voz().musicaCaiu();
    expect(aberto()).toBe(false);
    expect(voz().musicaErro).toBe("A música parou: o sistema encerrou a captura do som.");
  });

  it('com "Apertar para falar", quem abre é a tecla', async () => {
    await tocar();
    useSettingsStore.setState({ pttAtivo: true });
    await voz().toggleMusica();
    expect(aberto()).toBe(false);
  });

  it("ensurdecer no meio não perde o microfone: ele volta junto com o som", async () => {
    await tocar();
    voz().toggleDeafen();
    await voz().toggleMusica();
    expect(voz()).toMatchObject({ selfDeafened: true, selfMuted: true });
    voz().toggleDeafen();
    expect(aberto()).toBe(true);
  });

  it("voltar a ouvir com a música tocando não abre o microfone que ela segura", async () => {
    voz().toggleDeafen();
    await voz().toggleMusica();
    voz().toggleDeafen();
    expect(aberto()).toBe(false);
    await voz().toggleMusica();
    expect(aberto()).toBe(true);
  });
});

it("fechar o Uniduni com a música tocando não guarda o microfone fechado", async () => {
  await tocar();
  const guardar = useVoiceStore.persist.getOptions().partialize!;
  expect(guardar(voz())).toMatchObject({ selfMuted: false });
});

describe("a música que não começou", () => {
  it.each([
    ["negado", "Seu cargo não tem permissão para transmitir música nesta chamada."],
    ["sem-chamada", "A chamada ainda não está pronta. Tente de novo quando ela conectar."],
    ["recusada", "Não foi possível capturar o som do computador. Tente de novo."],
    ["cancelada", null],
  ])("%s", async (erro, frase) => {
    malha.definirMusica.mockResolvedValueOnce({ erro });
    voz().configurarVoz({ ...malha, definirVolumeMusica: vi.fn(), sair: vi.fn(async () => undefined) } as unknown as PortaDeMalha);
    await voz().toggleMusica();
    expect(voz()).toMatchObject({ musicaAtiva: false, musicaPendente: false, musicaErro: frase });
    expect(aberto()).toBe(true);
  });
});
