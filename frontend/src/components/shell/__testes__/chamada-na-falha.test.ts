/**
 * A chamada que sobrevive à tela quebrada — `frontend.md` §12, "Falhas do próprio app"
 * (emenda de 2026-11-28, B80).
 *
 * A malha, a captura e o áudio moram fora da árvore de componentes, então uma exceção de
 * render no meio de uma chamada derruba os controles e deixa a chamada de pé. O que se
 * afirma aqui é que a tela de falha enxerga essa chamada nos dois mundos (comunidade e
 * conversa direta), não a enxerga quando não há nada capturado, e devolve o mudo e a saída
 * pelos mesmos caminhos dos painéis de chamada.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const voz = vi.hoisted(() => ({
  definirMudo: vi.fn<(mudo: boolean) => void>(),
  desligar: vi.fn<() => Promise<void>>(async () => undefined),
}));
vi.mock("../../../live/dmVoz", () => voz);

import type { VoiceParticipant } from "../../../domain/types";
import { useVoiceStore } from "../../../store/voiceStore";
import {
  alternarMicrofoneNaFalha,
  chamadaNaFalha,
  desligarConversaNaFalha,
  oQueContinua,
} from "../chamadaNaFalha";

const FORA_DM = { estado: "fora", mudo: false, cameraLigada: false, telaLigada: false } as const;
const SEM_VOZ = {
  channelId: null,
  semChamada: null,
  localId: null,
  participants: [],
  selfMuted: false,
  shares: [],
  cameraPendente: false,
} as const;

function participante(over: Partial<VoiceParticipant> = {}): VoiceParticipant {
  return {
    identityId: "AA11",
    speaking: false,
    muted: false,
    deafened: false,
    cameraOn: false,
    sharingScreen: false,
    connectionToMe: "ok",
    ...over,
  };
}

function vozEmChamada(over: Partial<Parameters<typeof chamadaNaFalha>[0]> = {}) {
  return {
    ...SEM_VOZ,
    channelId: "ch-voz",
    localId: "aa11",
    participants: [participante()],
    ...over,
  };
}

describe("chamadaNaFalha — o que a tela de falha enxerga", () => {
  it("sem chamada não há nada a devolver", () => {
    expect(chamadaNaFalha(SEM_VOZ, FORA_DM)).toBeNull();
  });

  it("na comunidade, o participante publicado manda — e a chave casa sem caixa", () => {
    const c = chamadaNaFalha(vozEmChamada(), FORA_DM);
    expect(c).toEqual({ origem: "comunidade", mudo: false, camera: false, tela: false });
    expect(oQueContinua(c!)).toEqual(["microfone aberto"]);
  });

  it("sem participante publicado ainda, o mudo é a preferência da instalação", () => {
    const c = chamadaNaFalha(vozEmChamada({ participants: [], selfMuted: true }), FORA_DM);
    expect(c?.mudo).toBe(true);
  });

  it("câmera pendente e tela em `starting` já contam: o dispositivo está aberto", () => {
    const c = chamadaNaFalha(
      vozEmChamada({
        cameraPendente: true,
        shares: [{ presenterId: "AA11" }],
      }),
      FORA_DM,
    );
    expect(oQueContinua(c!)).toEqual(["microfone aberto", "câmera ligada", "tela compartilhada"]);
  });

  it("a chamada que não existe mais não conta", () => {
    const semChamada = { por: "encerramento" as const, adiantaTentar: true };
    expect(chamadaNaFalha(vozEmChamada({ semChamada }), FORA_DM)).toBeNull();
  });

  it("conversa direta chamando ou em chamada conta; tocando do lado de cá não", () => {
    expect(chamadaNaFalha(SEM_VOZ, { ...FORA_DM, estado: "recebendo" })).toBeNull();
    expect(chamadaNaFalha(SEM_VOZ, { ...FORA_DM, estado: "chamando" })?.origem).toBe("conversa");
    const c = chamadaNaFalha(SEM_VOZ, {
      estado: "na-chamada",
      mudo: true,
      cameraLigada: true,
      telaLigada: false,
    });
    expect(c).toEqual({ origem: "conversa", mudo: true, camera: true, tela: false });
    expect(oQueContinua(c!)).toEqual(["microfone mudo", "câmera ligada"]);
  });
});

describe("as ações da tela de falha vão pelos caminhos dos painéis", () => {
  beforeEach(() => {
    voz.definirMudo.mockClear();
    voz.desligar.mockClear();
    // Mesma caixa dos dois lados, como o roster e a identidade chegam do núcleo.
    useVoiceStore.setState({
      channelId: "ch-voz",
      stage: "connected",
      semChamada: null,
      localId: "aa11",
      participants: [participante({ identityId: "aa11" })],
      selfMuted: false,
      shares: [],
      cameraPendente: false,
    });
  });

  it("na conversa direta, o mudo é `definirMudo` com o inverso do estado atual", () => {
    alternarMicrofoneNaFalha({ origem: "conversa", mudo: false, camera: false, tela: false });
    expect(voz.definirMudo).toHaveBeenCalledWith(true);
    alternarMicrofoneNaFalha({ origem: "conversa", mudo: true, camera: false, tela: false });
    expect(voz.definirMudo).toHaveBeenLastCalledWith(false);
  });

  it("na comunidade, o mudo é o `toggleMute` da store, que o participante publicado reflete", () => {
    const antes = chamadaNaFalha(useVoiceStore.getState(), FORA_DM);
    alternarMicrofoneNaFalha(antes!);
    expect(chamadaNaFalha(useVoiceStore.getState(), FORA_DM)?.mudo).toBe(true);
    expect(voz.definirMudo).not.toHaveBeenCalled();
  });

  it("sair da conversa direta é o `desligar` de sempre", () => {
    desligarConversaNaFalha();
    expect(voz.desligar).toHaveBeenCalledOnce();
  });
});
