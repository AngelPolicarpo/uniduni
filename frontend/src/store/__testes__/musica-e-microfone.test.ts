/** O Modo Música controla apenas a captura do som do computador. */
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
    definirMudoImpositivo: vi.fn(),
    definirVolumeMusica: vi.fn(),
    fluxosParaGravacao: () => [],
  } as unknown as PortaDeMalha);
  voz().join(CANAL as never, EU);
});
afterEach(() => {
  voz().leave();
  voz().configurarVoz(null);
  useSettingsStore.setState({ pttAtivo: false });
  useVoiceStore.setState({ selfMuted: false, selfDeafened: false, mudoAntesDeEnsurdecer: false });
});

async function tocar() {
  const estavaAberto = aberto();
  ordem = [];
  await voz().toggleMusica();
  expect(voz().musicaAtiva).toBe(true);
  expect(aberto()).toBe(estavaAberto);
  expect(ordem).toEqual(["toca"]);
  ordem = [];
}

describe("a captura de música é independente do microfone", () => {
  it.each([true, false])("iniciar e parar preserva o microfone aberto = %s", async (microfoneAberto) => {
    if (!microfoneAberto) voz().toggleMute();
    await tocar();
    await voz().toggleMusica();
    expect(aberto()).toBe(microfoneAberto);
    expect(ordem).toEqual(["para"]);
  });

  it.each([
    ["sair da chamada", () => voz().leave()],
    ["trocar de canal", () => voz().join(OUTRO as never, EU)],
    ["Tentar de novo", () => voz().retryJoin()],
    ["o canal que foi excluído", () => voz().encerrada("O canal desta chamada foi excluído.")],
  ])("%s", async (_nome, acabar) => {
    await tocar();
    acabar();
    expect(voz().musicaAtiva).toBe(false);
    expect(aberto()).toBe(true);
    // Quem abre é a chamada nova, quando a malha já largou esta: aberto daqui, ele ainda saía nela.
    expect(ordem).not.toContain("abre");
  });

  it("quando o sistema encerra a captura, só a música para", async () => {
    await tocar();
    voz().musicaCaiu();
    expect(malha.definirMusica).toHaveBeenLastCalledWith(false);
    expect(ordem).toEqual(["para"]);
    expect(voz().musicaAtiva).toBe(false);
    expect(aberto()).toBe(true);
    expect(voz().musicaErro).toBe(
      "A música parou: o sistema encerrou a captura do som.",
    );
  });

  it("e a sala nunca ouve que me calei: com a música tocando, sai som daqui", async () => {
    await tocar();
    await voz().toggleMusica();
    expect(malha.mudarSelf.mock.calls.some(([p]) => (p as { muted?: boolean }).muted === true)).toBe(false);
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

  it.each([true, false])("mantém a mudança manual durante a música (aberto = %s)", async (microfoneAberto) => {
    if (microfoneAberto) voz().toggleMute();
    await tocar();
    voz().toggleMute();
    expect(aberto()).toBe(microfoneAberto);
    await voz().toggleMusica();
    expect(aberto()).toBe(microfoneAberto);
    expect(ordem).toEqual([microfoneAberto ? "abre" : "fecha", "para"]);
  });

  it("quando o sistema encerra a captura de quem já estava mudo, a frase não fala do microfone", async () => {
    voz().toggleMute();
    await voz().toggleMusica();
    voz().musicaCaiu();
    expect(aberto()).toBe(false);
    expect(voz().musicaErro).toBe("A música parou: o sistema encerrou a captura do som.");
  });

  it('com "Apertar para falar", quem abre é a tecla', async () => {
    useSettingsStore.setState({ pttAtivo: true });
    voz().aplicarPTT(false);
    await tocar();
    expect(aberto()).toBe(false);
    voz().aplicarPTT(true);
    await voz().toggleMusica();
    expect(aberto()).toBe(true);
    voz().aplicarPTT(false);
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

  it("voltar a ouvir com a música tocando respeita o estado de antes", async () => {
    voz().toggleDeafen();
    await tocar();
    voz().toggleDeafen();
    expect(aberto()).toBe(true);
    await voz().toggleMusica();
    expect(aberto()).toBe(true);
  });
});

it.each([true, false])("ao fechar o Uniduni a preferência continua sendo a do perfil (mudo = %s)", async (mudo) => {
  if (mudo) voz().toggleMute();
  await tocar();
  const guardar = useVoiceStore.persist.getOptions().partialize!;
  expect(guardar(voz())).toMatchObject({ selfMuted: mudo });
  expect(guardar(voz())).not.toHaveProperty("musicaMutarMic");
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
