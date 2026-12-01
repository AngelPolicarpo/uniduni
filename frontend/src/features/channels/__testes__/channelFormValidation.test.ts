import { describe, expect, it } from "vitest";
import { validateChannelForm } from "../channelFormModel";
import { channelName } from "../../../lib/channelName";

describe("validateChannelForm — regras e limites (§8.6, §8.7, §13)", () => {
  it("rejeita canal com mais de 32 code points", () => {
    const longo = "a".repeat(33);
    const errors = validateChannelForm(
      {
        type: "text",
        name: longo,
        categoryId: "cat-1",
        newCategoryName: "",
        topic: "",
        readOnly: false,
        canPostRoleIds: [],
        speechMode: "free",
        queueTurnSeconds: 300,
      maxParticipants: "",
      },
      [],
    );
    expect(errors.name).toBe("O nome pode ter no máximo 32 caracteres.");
  });

  it("aceita canal com exatamente 32 code points", () => {
    const exato = "a".repeat(32);
    const errors = validateChannelForm(
      {
        type: "text",
        name: exato,
        categoryId: "cat-1",
        newCategoryName: "",
        topic: "",
        readOnly: false,
        canPostRoleIds: [],
        speechMode: "free",
        queueTurnSeconds: 300,
      maxParticipants: "",
      },
      [],
    );
    expect(errors.name).toBeUndefined();
  });

  it("rejeita canal somente-leitura sem nenhum cargo autorizado a postar", () => {
    const errors = validateChannelForm(
      {
        type: "text",
        name: "avisos",
        categoryId: "cat-1",
        newCategoryName: "",
        topic: "",
        readOnly: true,
        canPostRoleIds: [],
        speechMode: "free",
        queueTurnSeconds: 300,
      maxParticipants: "",
      },
      [],
    );
    expect(errors.readOnly).toBe(
      "Selecione ao menos um cargo com permissão para postar.",
    );
  });

  it("aceita canal somente-leitura com ao menos um cargo autorizado", () => {
    const errors = validateChannelForm(
      {
        type: "text",
        name: "avisos",
        categoryId: "cat-1",
        newCategoryName: "",
        topic: "",
        readOnly: true,
        canPostRoleIds: ["role-admin"],
        speechMode: "free",
        queueTurnSeconds: 300,
      maxParticipants: "",
      },
      [],
    );
    expect(errors.readOnly).toBeUndefined();
  });
});

describe("channelName — normalização NFKC para voz (§8.7)", () => {
  it("aplica NFKC no nome do canal de voz", () => {
    // ﬀ (ligatura Unicode U+FB00) se decompõe em 'ff' sob NFKC
    const canalVoz = channelName("voice", "Sala ﬀ");
    expect(canalVoz).toBe("Sala ff");
  });
});
