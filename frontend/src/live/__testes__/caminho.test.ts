/**
 * As contas sobre o que o navegador informa de uma ligação (§17.2, §17.6): por quem começar a perguntar, por onde ela
 * passa, quanto se perde e, quando não há caminho, o que dizer.
 */
import { describe, expect, it } from "vitest";

import {
  anotaQuemAjuda,
  caminhoEscolhido,
  configuracaoDaConexao,
  leituraDeSaida,
  motivoDaFalha,
  paraComecar,
  urlsDe,
  type Servidor,
} from "../caminho";

const BIA = "bb".repeat(32);
const relatorio = (...linhas: Array<Record<string, unknown>>): RTCStatsReport =>
  new Map(linhas.map((l, i) => [String(l["id"] ?? i), { id: String(i), ...l }])) as unknown as RTCStatsReport;

const daqui: Servidor = { urls: "stun:203.0.113.7:4000" };
const tunel: Servidor = { urls: ["turn:127.0.0.1:5000?transport=udp"], username: "eu", credential: "segredo" };
const deFora: Servidor = { urls: "stun:stun.exemplo.org:3478", terceiro: true };

describe("a configuração da conexão", () => {
  it("leva só o que o navegador entende, e sempre pede um caminho só para tudo", () => {
    const config = configuracaoDaConexao([daqui, { ...tunel, ajuda: BIA }, deFora]);
    expect(config).toStrictEqual({
      iceServers: [
        { urls: daqui.urls },
        { urls: tunel.urls, username: "eu", credential: "segredo" },
        { urls: deFora.urls },
      ],
      bundlePolicy: "max-bundle",
    });
    expect(configuracaoDaConexao([])).toStrictEqual({ iceServers: [], bundlePolicy: "max-bundle" });
  });

  it("um endereço ou vários, a leitura é a mesma", () => {
    expect([urlsDe(daqui), urlsDe(tunel)]).toEqual([[daqui.urls], tunel.urls]);
  });
});

describe("por quem começar", () => {
  it("os de fora ficam para depois se alguém da comunidade pode dizer como sou visto", () => {
    expect(paraComecar([daqui, tunel, deFora])).toEqual({ lista: [daqui, tunel], faltam: true });
  });
  it.each<[string, Servidor[]]>([
    ["ninguém daqui sabe dizer", [tunel, deFora]],
    ["só há os de fora", [deFora]],
    ["não há nenhum de fora", [daqui, tunel]],
    ["não há nenhum", []],
  ])("vão todos se %s", (_oQue, servidores) => {
    expect(paraComecar(servidores)).toEqual({ lista: servidores, faltam: false });
  });
});

describe("por onde passa", () => {
  const par = { id: "p", type: "candidate-pair", state: "succeeded", nominated: true, localCandidateId: "l", responsesReceived: 7 };
  const meu = (candidateType: string, url?: string) => ({ id: "l", type: "local-candidate", candidateType, url });
  const transporte = { id: "t", type: "transport", selectedCandidatePairId: "p" };
  const ninguem = new Map<string, string>();

  it("é o par que o navegador diz ter escolhido, e não outro que também responda", () => {
    const outro = { ...par, id: "p2", localCandidateId: "l2", responsesReceived: 3 };
    const r = relatorio(par, outro, transporte, meu("host"), { ...meu("relay", "turn:127.0.0.1:1"), id: "l2" });
    expect(caminhoEscolhido(r, ninguem)).toEqual({ tipo: "host", ajuda: null, respostas: 7 });
  });
  it("sem ele dizer, é o que foi nomeado e responde", () => {
    const r = relatorio({ ...par, id: "p3", state: "failed" }, { ...par, id: "p4", nominated: false }, par, meu("srflx"));
    expect(caminhoEscolhido(r, ninguem)).toMatchObject({ tipo: "srflx" });
  });
  it("e se ainda não há nenhum, não se inventa um", () => {
    expect(caminhoEscolhido(relatorio(), ninguem)).toBeNull();
    expect(caminhoEscolhido(relatorio({ ...par, state: "in-progress" }, meu("host")), ninguem)).toBeNull();
    expect(caminhoEscolhido(relatorio(transporte, par), ninguem)).toBeNull();
  });

  it("pelo Uniduni, diz se passa pelo computador de quem ajuda, e de quem", () => {
    const ajudam = new Map<string, string>();
    anotaQuemAjuda(ajudam, [tunel, { urls: "turn:127.0.0.1:6000", ajuda: BIA }, deFora]);
    const pela = (url: string) => caminhoEscolhido(relatorio(transporte, par, meu("relay", url)), ajudam)?.ajuda;
    expect(pela("turn:127.0.0.1:6000?transport=udp")).toBe(BIA);
    expect(pela("turn:127.0.0.1:5000?transport=udp")).toBeNull();
    // Um endereço direto descoberto por esse servidor não passa por ele.
    expect(caminhoEscolhido(relatorio(transporte, par, meu("srflx", "turn:127.0.0.1:6000")), ajudam)?.ajuda).toBeNull();
  });

  it("quem ajudava é lembrado depois de sair da lista, até o lugar passar a ser de outra pessoa", () => {
    const ajudam = new Map<string, string>();
    const lugar = { urls: ["turn:127.0.0.1:6000"] };
    anotaQuemAjuda(ajudam, [{ ...lugar, ajuda: BIA }]);
    anotaQuemAjuda(ajudam, [tunel]);
    expect([...ajudam.values()]).toEqual([BIA]);
    const caio = "cc".repeat(32);
    anotaQuemAjuda(ajudam, [{ ...lugar, ajuda: caio }]);
    expect([...ajudam.values()]).toEqual([caio]);
    anotaQuemAjuda(ajudam, [lugar]);
    expect(ajudam.size).toBe(0);
  });
});

describe("quanto se perde", () => {
  it("quem diz é quem recebe, e os contadores são desde o começo", () => {
    const r = relatorio(
      { type: "remote-inbound-rtp", roundTripTime: 0.05, packetsLost: 12 },
      { type: "outbound-rtp", packetsSent: 340 },
      { type: "inbound-rtp", packetsLost: 99 },
    );
    expect(leituraDeSaida(r)).toEqual({ rttMs: 50, perdidosAcumulados: 12, enviadosAcumulados: 340 });
  });
  it("sem nada medido do outro lado, não há leitura: zero seria inventado", () => {
    expect(leituraDeSaida(relatorio({ type: "outbound-rtp", packetsSent: 340 }))).toBeNull();
    expect(leituraDeSaida(relatorio({ type: "remote-inbound-rtp", roundTripTime: 0.02 }))).toEqual({
      rttMs: 20,
      perdidosAcumulados: 0,
      enviadosAcumulados: 0,
    });
  });
});

describe("quando não há caminho", () => {
  it.each([
    [{ temRede: false, respondeu: false }, "sem-rede"],
    [{ temRede: false, respondeu: true }, "sem-rede"],
    [{ temRede: true, respondeu: false }, "sem-resposta"],
    [{ temRede: true, respondeu: true }, "sem-caminho"],
  ] as const)("%j é %s", (visto, codigo) => {
    expect(motivoDaFalha(visto).codigo).toBe(codigo);
  });
  it("cada um pede uma coisa diferente, em palavras que não são de técnico", () => {
    const textos = [
      motivoDaFalha({ temRede: false, respondeu: false }).texto,
      motivoDaFalha({ temRede: true, respondeu: false }).texto,
      motivoDaFalha({ temRede: true, respondeu: true }).texto,
    ];
    expect(new Set(textos).size).toBe(3);
    for (const t of textos) {
      expect(t).not.toMatch(/\b(ICE|STUN|TURN|NAT|UDP|relay|peer|host|candidat|WebRTC|proxy)/i);
      expect(t).toMatch(/\.$/);
    }
  });
});
