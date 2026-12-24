/**
 * §10, 3.1 → Rede — a chave do STUN de terceiro (`backend-v2.md` §17.2, emenda de
 * 2026-12-01, B29), o indicador de configuração não padrão (U-21, B81), o diagnóstico que
 * pergunta ao núcleo e o texto de U-27.
 *
 * O que se afirma: a tela espelha o que o núcleo resolveu (o ambiente trava a chave e ela
 * não escreve nada), o diagnóstico mostra o que `diag.run` mediu — nunca um número
 * sorteado —, e os textos nomeiam o servidor, o IP e o que a chave NÃO esconde.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistido, useSettingsStore, type RedeDoNucleo, type StunDeTerceiro } from "../../../store/settingsStore";
import {
  AVISO_INVISIVEL_NA_REDE,
  AVISO_SEM_DESCOBERTA_LOCAL,
  ROTULO_DA_CHAVE_DE_REDE,
  TEXTO_PRESENCA_INVISIVEL,
  avisoDoStunDeTerceiro,
  leituraDoDiagnostico,
  nomesDosServidores,
  textoAssinaturasInvalidas,
  textoDaConfigInvalida,
  textoDesmentidos,
} from "../avisosDeRede";

const GOOGLE = "stun:stun.l.google.com:19302";

function porta(
  diag: () => Promise<{ natType: string; peerCount: number; stunReachable?: boolean }> = async () => ({ natType: "moderate", peerCount: 3 }),
  rede: () => Promise<RedeDoNucleo> = async () => ({
    thirdPartyStun: { enabled: true, servers: [GOOGLE], source: "default" },
    nonDefault: [],
    integrity: [],
  }),
) {
  return {
    setDevice: vi.fn().mockResolvedValue({}),
    setVolume: vi.fn().mockResolvedValue({}),
    setNotifications: vi.fn().mockResolvedValue({}),
    setThirdPartyStun: vi.fn().mockResolvedValue({}),
    diagnosticar: vi.fn(diag),
    lerRede: vi.fn(rede),
  };
}

function rede(stun: StunDeTerceiro, nonDefault: string[] = []) {
  return { network: { thirdPartyStun: stun, nonDefault } };
}

beforeEach(() => {
  useSettingsStore.getState().configurarEscrita(null);
  useSettingsStore.setState({
    natType: null,
    connectedPeers: null,
    stunReachable: null,
    diagnosticRunning: false,
    diagnosticFailed: false,
    stunDeTerceiro: null,
    redeForaDoPadrao: [],
    integridade: [],
    configInvalida: [],
  });
});

describe("a chave do STUN de terceiro espelha o núcleo", () => {
  it("query.preferences hidrata a chave e o indicador", () => {
    useSettingsStore.getState().aplicarRemoto(rede({ enabled: true, servers: [GOOGLE], source: "default" }, ["P2P_DATA_DIR"]));
    const s = useSettingsStore.getState();
    expect(s.stunDeTerceiro).toEqual({ enabled: true, servers: [GOOGLE], source: "default" });
    expect(s.redeForaDoPadrao).toEqual(["P2P_DATA_DIR"]);
  });

  it("desligar aplica na hora, mantém o servidor nomeado e manda `false` ao núcleo", () => {
    const p = porta();
    useSettingsStore.getState().configurarEscrita(p);
    useSettingsStore.getState().aplicarRemoto(rede({ enabled: true, servers: [GOOGLE], source: "default" }));

    useSettingsStore.getState().setStunDeTerceiro(false);

    expect(useSettingsStore.getState().stunDeTerceiro).toEqual({ enabled: false, servers: [GOOGLE], source: "user" });
    expect(p.setThirdPartyStun).toHaveBeenCalledWith(false);
  });

  it("com a origem no ambiente a chave não escreve nada — mudaria a tela e não a rede", () => {
    const p = porta();
    useSettingsStore.getState().configurarEscrita(p);
    const doAmbiente: StunDeTerceiro = { enabled: true, servers: ["stun:meu.example:3478"], source: "env" };
    useSettingsStore.getState().aplicarRemoto(rede(doAmbiente));

    useSettingsStore.getState().setStunDeTerceiro(false);

    expect(useSettingsStore.getState().stunDeTerceiro).toEqual(doAmbiente);
    expect(p.setThirdPartyStun).not.toHaveBeenCalled();
  });

  it("chave e indicador não persistem no navegador: o núcleo é a fonte", () => {
    useSettingsStore.getState().aplicarRemoto(rede({ enabled: false, servers: [GOOGLE], source: "user" }, ["P2P_BOOTSTRAP"]));
    const guardado = persistido(useSettingsStore.getState()) as Record<string, unknown>;
    expect(guardado).not.toHaveProperty("stunDeTerceiro");
    expect(guardado).not.toHaveProperty("redeForaDoPadrao");
    expect(guardado).not.toHaveProperty("integridade");
    expect(guardado).not.toHaveProperty("natType");
    expect(guardado).not.toHaveProperty("connectedPeers");
    expect(guardado).not.toHaveProperty("stunReachable");
    expect(guardado).not.toHaveProperty("diagnosticFailed");
  });
});

describe("o diagnóstico mostra o que diag.run mediu", () => {
  it("nasce sem medida — a tela não mostra número que não mediu", () => {
    const s = useSettingsStore.getInitialState();
    expect(s.natType).toBeNull();
    expect(s.connectedPeers).toBeNull();
  });

  it("o resultado do núcleo é o que fica, e pedir de novo pergunta de novo", async () => {
    const respostas = [
      { natType: "open", peerCount: 4 },
      { natType: "cgnat", peerCount: 1 },
    ];
    const p = porta(async () => respostas.shift()!);
    useSettingsStore.getState().configurarEscrita(p);
    const sorteio = vi.spyOn(Math, "random");

    await useSettingsStore.getState().runDiagnostic();
    expect(useSettingsStore.getState()).toMatchObject({ natType: "open", connectedPeers: 4, diagnosticRunning: false });

    await useSettingsStore.getState().runDiagnostic();
    expect(useSettingsStore.getState()).toMatchObject({ natType: "cgnat", connectedPeers: 1 });
    expect(p.diagnosticar).toHaveBeenCalledTimes(2);
    expect(sorteio).not.toHaveBeenCalled();
    sorteio.mockRestore();
  });

  it("nome fora dos três vira o pior caso, como no núcleo", async () => {
    useSettingsStore.getState().configurarEscrita(porta(async () => ({ natType: "estranho", peerCount: 0 })));
    await useSettingsStore.getState().runDiagnostic();
    expect(useSettingsStore.getState().natType).toBe("cgnat");
  });

  it("sem resposta do núcleo não há medida, e o estado de execução termina", async () => {
    useSettingsStore.getState().configurarEscrita(porta(async () => Promise.reject(new Error("caiu"))));
    await useSettingsStore.getState().runDiagnostic();
    expect(useSettingsStore.getState()).toMatchObject({
      natType: null,
      connectedPeers: null,
      diagnosticRunning: false,
      diagnosticFailed: true,
    });
  });

  it("a medida que falha não apaga a anterior, e a seguinte limpa a falha", async () => {
    const respostas = [
      async () => ({ natType: "open", peerCount: 4 }),
      async () => Promise.reject(new Error("caiu")),
      async () => ({ natType: "moderate", peerCount: 2, stunReachable: true }),
    ];
    useSettingsStore.getState().configurarEscrita(porta(() => respostas.shift()!()));
    await useSettingsStore.getState().runDiagnostic();
    await useSettingsStore.getState().runDiagnostic();
    expect(useSettingsStore.getState()).toMatchObject({ natType: "open", connectedPeers: 4, diagnosticFailed: true });
    await useSettingsStore.getState().runDiagnostic();
    expect(useSettingsStore.getState()).toMatchObject({ natType: "moderate", stunReachable: true, diagnosticFailed: false });
  });
});

describe("a leitura do diagnóstico fala das chamadas, com o termo técnico à parte", () => {
  const ler = (natType: "open" | "moderate" | "cgnat", connectedPeers: number, stunReachable: boolean | null = true) =>
    leituraDoDiagnostico({ natType, connectedPeers, stunReachable });

  it("conta pessoas, com o número concordando", () => {
    expect(ler("moderate", 0).detalhe).toBe("Ninguém conectado agora · NAT moderado");
    expect(ler("moderate", 1).detalhe).toBe("1 pessoa conectada agora · NAT moderado");
    expect(ler("open", 14).detalhe).toBe("14 pessoas conectadas agora · sem NAT restritivo");
  });

  it("o termo técnico não vai no título nem no efeito", () => {
    for (const nat of ["open", "moderate", "cgnat"] as const) {
      const { titulo, efeito } = ler(nat, 3);
      expect(`${titulo} ${efeito}`).not.toMatch(/NAT|peer|pares|STUN/i);
    }
  });

  it("no pior caso, diz o que segue funcionando e o que pode falhar", () => {
    const l = ler("cgnat", 2);
    expect(l.bom).toBe(false);
    expect(l.efeito).toContain("Voz e câmera seguem");
    expect(l.efeito).toContain("compartilhar a tela pode falhar");
  });

  it("sem ninguém e sem servidor alcançado é falta de resposta, e não culpa do provedor", () => {
    expect(ler("cgnat", 0, false).titulo).toBe("Sem resposta da rede");
    // Com alguém conectado, ou com o servidor respondendo, a rede existe: é o NAT mesmo.
    expect(ler("cgnat", 1, false).titulo).toBe("Conexão direta difícil nesta rede");
    expect(ler("cgnat", 0, true).titulo).toBe("Conexão direta difícil nesta rede");
  });
});

describe("os textos dizem o que a chave faz e o que não faz", () => {
  it("o aviso nomeia o servidor, diz que ele vê o IP e quando a mudança vale", () => {
    const t = avisoDoStunDeTerceiro({ enabled: true, servers: [GOOGLE], source: "default" });
    expect(t).toContain("stun.l.google.com:19302");
    expect(t).not.toContain("stun:stun");
    expect(t).toContain("vê o seu IP");
    expect(t).toContain("próxima chamada");
    expect(t).toContain("podem não conectar");
    expect(t).toContain("esse servidor nunca é consultado");
  });

  it("vindo do ambiente, o aviso explica a trava; vazio, diz que o ambiente desligou", () => {
    expect(avisoDoStunDeTerceiro({ enabled: true, servers: ["stun:meu.example:3478"], source: "env" })).toContain(
      "travada",
    );
    expect(avisoDoStunDeTerceiro({ enabled: false, servers: [], source: "env" })).toContain("Desligado pela variável P2P_STUN_SERVERS");
  });

  it("o indicador nomeia as três chaves de §25.5 pelo que elas são e por como se desfazem", () => {
    expect(Object.keys(ROTULO_DA_CHAVE_DE_REDE).sort()).toEqual(["P2P_BOOTSTRAP", "P2P_DATA_DIR", "P2P_STUN_SERVERS"]);
    expect(ROTULO_DA_CHAVE_DE_REDE["P2P_DATA_DIR"]).toContain("--user-data-dir");
  });

  it("lista de servidores sai sem o prefixo do esquema", () => {
    expect(nomesDosServidores(["stun:a.example:3478", "stuns:b.example:5349"])).toBe("a.example:3478, b.example:5349");
  });

  it("U-27: o texto obrigatório está no seletor de presença, junto do que continua valendo", () => {
    expect(AVISO_INVISIVEL_NA_REDE).toBe(
      "Invisível esconde você da lista de membros, mas não esconde que este computador está conectado à comunidade: isso é visível para quem participa da mesma rede de distribuição.",
    );
    expect(TEXTO_PRESENCA_INVISIVEL).toContain("continua recebendo tudo");
    expect(TEXTO_PRESENCA_INVISIVEL).toContain(AVISO_INVISIVEL_NA_REDE);
  });

  it("U-26: a aba declara que não há descoberta em rede local", () => {
    expect(AVISO_SEM_DESCOBERTA_LOCAL).toContain("mesma rede local, sem acesso à internet, não se encontram");
  });
});

describe("U-22 e L-18 — a integridade de cada comunidade", () => {
  const CID = "c".repeat(64);

  it("query.preferences hidrata a integridade, e a aba relê ao abrir", async () => {
    const p = porta(undefined, async () => ({
      thirdPartyStun: { enabled: true, servers: [GOOGLE], source: "default" },
      nonDefault: [],
      integrity: [{ communityId: CID, ackMismatch: 2, badSignature: 1, badHostSignature: 0 }],
    }));
    useSettingsStore.getState().configurarEscrita(p);
    expect(useSettingsStore.getState().integridade).toEqual([]);

    await useSettingsStore.getState().recarregarRede();

    expect(p.lerRede).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().integridade).toEqual([
      { communityId: CID, ackMismatch: 2, badSignature: 1, badHostSignature: 0 },
    ]);
  });

  it("sem resposta do núcleo, fica o que a leitura anterior trouxe", async () => {
    useSettingsStore.setState({ integridade: [{ communityId: CID, ackMismatch: 1, badSignature: 0, badHostSignature: 0 }] });
    useSettingsStore.getState().configurarEscrita(porta(undefined, async () => Promise.reject(new Error("caiu"))));
    await useSettingsStore.getState().recarregarRede();
    expect(useSettingsStore.getState().integridade).toHaveLength(1);
  });

  it("U-22: a frase obrigatória, com o número concordando", () => {
    expect(textoDesmentidos(3)).toContain(
      "Quem hospeda confirmou 3 operações suas que não aparecem no histórico da comunidade.",
    );
    expect(textoDesmentidos(1)).toContain("Quem hospeda confirmou 1 operação sua que não aparece no histórico da comunidade.");
    expect(textoDesmentidos(2)).toContain("O Uniduni volta a enviá-las.");
    expect(textoDesmentidos(1)).toContain("O Uniduni volta a enviá-la.");
    expect(textoDesmentidos(2)).toContain("não para impedir");
  });

  it("L-18: diz o que indica e que é alarme, não defesa", () => {
    const t = textoAssinaturasInvalidas(2);
    expect(t).toContain("2 registros com assinatura inválida");
    expect(t).toContain("avisa, mas continua conectado");
    expect(textoAssinaturasInvalidas(1)).toContain("1 registro com assinatura inválida");
  });
});

describe("§27.2 `config.invalid` — o que a configuração pediu e o que valeu", () => {
  it("query.preferences hidrata a lista, ela não persiste no navegador e a aba a relê", async () => {
    const lista = [{ key: "P2P_OUTBOX_MAX_ITEMS", given: "99999", used: "5000", source: "env" as const }];
    const p = porta(undefined, async () => ({
      thirdPartyStun: { enabled: true, servers: [GOOGLE], source: "default" },
      nonDefault: [],
      integrity: [],
      invalidConfig: lista,
    }));
    useSettingsStore.getState().configurarEscrita(p);
    await useSettingsStore.getState().recarregarRede();
    expect(useSettingsStore.getState().configInvalida).toEqual(lista);
    // O núcleo é a fonte: guardada aqui, a lista apareceria depois de o valor ser corrigido.
    expect("configInvalida" in persistido(useSettingsStore.getState())).toBe(false);
  });

  it("cada linha diz a chave, de onde veio, o pedido e o usado", () => {
    expect(textoDaConfigInvalida({ key: "P2P_OUTBOX_MAX_ITEMS", given: "99999", used: "5000", source: "env" })).toBe(
      "P2P_OUTBOX_MAX_ITEMS (variável de ambiente): pedido 99999, usado 5000.",
    );
    expect(textoDaConfigInvalida({ key: "P2P_LOG_LEVEL", given: "\"verboso\"", used: "info", source: "file" })).toBe(
      'P2P_LOG_LEVEL (config.json): pedido "verboso", usado info.',
    );
  });

  it("chave ignorada não repete o valor, e o arquivo ilegível diz que foi ignorado inteiro", () => {
    expect(
      textoDaConfigInvalida({ key: "P2P_DATA_DIR", given: "(omitido)", used: "ignorada: esta chave só vale como variável de ambiente", source: "file" }),
    ).toBe("P2P_DATA_DIR (config.json): ignorada: esta chave só vale como variável de ambiente.");
    expect(textoDaConfigInvalida({ key: "config.json", given: "JSON inválido", used: "arquivo ignorado", source: "file" })).toBe(
      "config.json: JSON inválido. O arquivo inteiro foi ignorado.",
    );
  });
});
