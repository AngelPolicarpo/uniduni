/**
 * O que uma pessoa fez, valeu aqui, e deixou de valer na ordem de todos (§18): o aviso diz o que foi e por quê, em poucas
 * linhas, e cala quando não há o que contar.
 */
import { describe, expect, it } from "vitest";

import { avisosDoQueNaoValeu, type AcaoQueNaoValeu } from "../naoValeu";

const diz = (acoes: AcaoQueNaoValeu[], comunidade: string | undefined = "Vale do Código") => avisosDoQueNaoValeu(acoes, comunidade);

describe("a mensagem cujo canal foi excluído", () => {
  const foi = (canal?: string): AcaoQueNaoValeu => ({ kind: "message.send", code: "E_CHANNEL_NOT_FOUND", canal });
  it("diz quantas, e de que canal", () => {
    expect(diz([foi("geral")])).toEqual(["1 mensagem não foi enviada: #geral de Vale do Código não existe mais."]);
    expect(diz([foi("geral"), foi("avisos"), foi("geral")])).toEqual([
      "2 mensagens não foram enviadas: #geral de Vale do Código não existe mais.",
      "1 mensagem não foi enviada: #avisos de Vale do Código não existe mais.",
    ]);
  });
  it("sem saber o nome do canal nem o da comunidade, a frase continua de pé", () => {
    expect(avisosDoQueNaoValeu([foi()], undefined)).toEqual(["1 mensagem não foi enviada: o canal não existe mais."]);
  });
});

describe("as outras ações", () => {
  it.each<[string, string, string]>([
    ["message.edit", "E_NOT_FOUND", "Você tinha editado uma mensagem em Vale do Código, mas isso não valeu: a mensagem não existe mais."],
    ["mod.timeout", "E_NOT_FOUND", "Você tinha aplicado um timeout em Vale do Código, mas isso não valeu: a pessoa já não está na comunidade."],
    ["member.setRoles", "E_NOT_FOUND", "Você tinha mudado os cargos de alguém em Vale do Código, mas isso não valeu: a pessoa já não está na comunidade."],
    ["role.update", "E_NOT_FOUND", "Você tinha editado um cargo em Vale do Código, mas isso não valeu: esse cargo não existe mais."],
    ["invite.revoke", "E_NOT_FOUND", "Você tinha revogado um convite em Vale do Código, mas isso não valeu: esse convite não existe mais."],
  ])("%s com %s diz do que se trata", (kind, code, frase) => {
    expect(diz([{ kind, code }])).toEqual([frase]);
  });

  it("a recusa que tem nome é dita pelo nome dela", () => {
    const [frase] = diz([{ kind: "channel.create", code: "E_PERMISSION_DENIED" }]);
    expect(frase).toMatch(/^Você tinha criado um canal em Vale do Código, mas isso não valeu: [a-zà-ú].*[^.]\.$/);
    expect(frase).not.toContain("E_");
  });

  it("várias viram um aviso só, junto do das mensagens", () => {
    expect(
      diz([
        { kind: "role.create", code: "E_PERMISSION_DENIED" },
        { kind: "message.send", code: "E_CHANNEL_NOT_FOUND", canal: "geral" },
        { kind: "channel.move", code: "E_PERMISSION_DENIED" },
      ]),
    ).toEqual([
      "1 mensagem não foi enviada: #geral de Vale do Código não existe mais.",
      "2 coisas que você fez em Vale do Código não valeram: alguém tinha mudado algo antes.",
    ]);
  });

  it("o que a pessoa queria já foi feito por outra: não há o que avisar, nem o que contar", () => {
    const ja: AcaoQueNaoValeu[] = [
      { kind: "message.delete", code: "E_NOT_FOUND" },
      { kind: "message.delete", code: "E_MESSAGE_DELETED" },
      { kind: "thread.create", code: "E_THREAD_EXISTS" },
      { kind: "channel.delete", code: "E_CHANNEL_NOT_FOUND" },
      { kind: "category.delete", code: "E_CATEGORY_NOT_FOUND" },
      { kind: "role.delete", code: "E_NOT_FOUND" },
      { kind: "mod.kick", code: "E_NOT_FOUND" },
      { kind: "mod.revokeBan", code: "E_NOT_BANNED" },
    ];
    expect(diz(ja)).toEqual([]);
    expect(diz([...ja, { kind: "mod.ban", code: "E_PERMISSION_DENIED" }])[0]).toMatch(/^Você tinha banido alguém/);
  });

  it("o que o programa faz sozinho não vira aviso", () => {
    expect(diz([{ kind: "member.setBlobsCore", code: "E_NOT_MEMBER" }, { kind: "coisa.nova", code: "E_VALIDATION" }])).toEqual([]);
  });
});
