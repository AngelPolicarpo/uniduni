/**
 * `backend-v2.md` §6.6/§17.4 (emenda de 2026-12-01, B38) — o limite de participantes por canal
 * de voz, do lado da tela.
 *
 * O que se afirma: o campo aceita vazio (sem limite) e inteiros da faixa, e não sugere número;
 * a ocupação usa a contagem do evento, que passa da lista de cinco chaves; o adaptador leva o
 * limite e a contagem; e a recusa da sala cheia, como toda recusa nomeada, chega à tela com o
 * nome dela, e não como falha de microfone.
 */

import { describe, expect, it } from "vitest";
import {
  MAX_PARTICIPANTS_MAX,
  limiteDoFormulario,
  temErro,
  validateChannelForm,
  type ChannelFormValue,
} from "../channelFormModel";
import { canal } from "../../../live/adaptadores";
import { motivoDoErroDeMicrofone } from "../../../live/som";
import { useCommunityStore } from "../../../store/communityStore";
import { motivoDaEntrada } from "../../../store/voiceStore";
import { IpcCommandError } from "../../../ipc/frames";
import type { ChannelDto } from "../../../ipc/dto";

const base: ChannelFormValue = {
  type: "voice",
  name: "sala",
  topic: "",
  categoryId: "cat",
  newCategoryName: "",
  readOnly: false,
  canPostRoleIds: [],
  speechMode: "free",
  queueTurnSeconds: 300,
  maxParticipants: "",
};

describe("o campo de limite", () => {
  it("vazio é sem limite; inteiro da faixa é o limite; o resto é inválido", () => {
    expect(limiteDoFormulario("")).toBeNull();
    expect(limiteDoFormulario("  ")).toBeNull();
    expect(limiteDoFormulario("10")).toBe(10);
    expect(limiteDoFormulario(String(MAX_PARTICIPANTS_MAX))).toBe(MAX_PARTICIPANTS_MAX);
    for (const ruim of ["0", "-3", "1.5", "abc", String(MAX_PARTICIPANTS_MAX + 1)]) {
      expect(limiteDoFormulario(ruim), ruim).toBeUndefined();
    }
  });

  it("valor inválido bloqueia salvar só em canal de voz", () => {
    expect(temErro(validateChannelForm({ ...base, maxParticipants: "0" }, []))).toBe(true);
    expect(validateChannelForm({ ...base, maxParticipants: "0" }, []).maxParticipants).toContain("deixe vazio");
    expect(temErro(validateChannelForm({ ...base, maxParticipants: "" }, []))).toBe(false);
    expect(temErro(validateChannelForm({ ...base, type: "text", maxParticipants: "0" }, []))).toBe(false);
  });
});

const dto = (sobre?: Partial<ChannelDto>): ChannelDto => ({
  id: "ch-voz",
  name: "sala",
  type: 1,
  rank: "a0",
  readOnly: false,
  readOnlyForRoleIds: [],
  muted: false,
  unread: { count: 0, mentions: 0 },
  speechMode: 0,
  queueTurnSeconds: 300,
  ...sobre,
});

describe("o adaptador e a ocupação", () => {
  it("o limite e a contagem da estrutura chegam ao Channel", () => {
    const c = canal("com", "cat", dto({ maxParticipants: 8, voice: { count: 7, firstKeys: [] } }));
    expect(c.maxParticipants).toBe(8);
    expect(c.voiceParticipantCount).toBe(7);
    expect(canal("com", "cat", dto()).maxParticipants).toBeUndefined();
  });

  it("voice.occupancyChanged guarda a contagem, que passa da lista de cinco chaves", () => {
    useCommunityStore.setState((s) => ({
      remote: { ...s.remote, channels: { ...s.remote.channels, "ch-voz": canal("com", "cat", dto()) } },
    }));
    useCommunityStore.getState().aplicarOcupacaoDeVoz("ch-voz", ["a", "b", "c", "d", "e"], 8);
    const ch = useCommunityStore.getState().remote.channels["ch-voz"]!;
    expect(ch.voiceParticipantIds).toHaveLength(5);
    expect(ch.voiceParticipantCount).toBe(8);
    // Sem contagem (evento antigo), a lista é a contagem.
    useCommunityStore.getState().aplicarOcupacaoDeVoz("ch-voz", ["a", "b"]);
    expect(useCommunityStore.getState().remote.channels["ch-voz"]!.voiceParticipantCount).toBe(2);
  });
});

describe("a recusa de entrada chega com o nome dela", () => {
  const recusa = (code: string) => new IpcCommandError({ code, message: code });

  it("sala cheia é sala cheia", () => {
    expect(motivoDaEntrada(recusa("E_CHANNEL_FULL"))).toContain("O canal está cheio");
  });

  it("toda recusa nomeada tem a frase dela, e nenhuma vira falha de microfone", () => {
    expect(motivoDaEntrada(recusa("E_PERMISSION_DENIED"))).toBe("Você não tem permissão para falar neste canal.");
    expect(motivoDaEntrada(recusa("E_NOT_READY"))).toContain("ainda está abrindo");
    expect(motivoDaEntrada(recusa("E_TIMED_OUT"))).toContain("timeout");
    for (const code of ["E_CHANNEL_FULL", "E_PERMISSION_DENIED", "E_BANNED", "E_NOT_MEMBER"]) {
      expect(motivoDaEntrada(recusa(code))).not.toContain("microfone");
    }
  });

  it("a falha de captura continua sendo de microfone", () => {
    const negado = Object.assign(new Error("negado"), { name: "NotAllowedError" });
    expect(motivoDoErroDeMicrofone(negado)).toBe("O sistema não autorizou o acesso ao microfone.");
  });
});
