/**
 * Uma chamada (§17.2, §17.4): entrar e sair, quem está nela, o microfone, o mudo e a câmera de todos. A ligação com cada
 * pessoa está em `par.test.ts`, e o som que sai, em `som.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MalhaDeVoz, souOIniciador, tetoDaCamera } from "../voz";
import { ate, Fluxo, passa, Trilha } from "../../testes/ligacaoDeMentira";
import { chaveDe, Sala, type Pessoa } from "../../testes/salaDeMentira";

let sala: Sala;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("MediaStream", Fluxo);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  sala = new Sala();
});
afterEach(() => {
  expect(sala.internet.recusas).toEqual([]);
  sala.fecha();
  vi.useRealTimers();
});

const pessoas = (...nomes: string[]): Pessoa[] => nomes.map((n) => sala.pessoa(n));
/** Espera que isto termine, com o tempo andando. */
async function termina<T>(p: Promise<T>): Promise<T> {
  let fim = false;
  void p.catch(() => undefined).finally(() => (fim = true));
  await ate("termina", () => fim, 1_000);
  return p;
}
async function todos(...nomes: string[]): Promise<Pessoa[]> {
  const ps = pessoas(...nomes);
  for (const p of ps) void p.entra();
  await ate("todos se ouvem", () => ps.every((a) => ps.every((b) => a === b || a.ouve(b))), 2_000);
  await passa(1_200);
  return ps;
}
const microfone = (nome = "microfone"): { trilha: Trilha; abre: () => Promise<Fluxo> } => {
  const trilha = new Trilha("audio", nome);
  return { trilha, abre: async () => new Fluxo([trilha]) };
};
/** O que este computador manda pela linha, a cada pessoa. */
const manda = (p: Pessoa, linha: number): Array<Trilha | null> =>
  sala.internet.de(p.nome).map((pc) => pc.getTransceivers()[linha]?.sender.track ?? null);
const semLigacao = (): string[] => [...sala.internet.pcs.values()].map((pc) => pc.dono);

describe("entrar", () => {
  it("o núcleo decide antes de o microfone abrir", async () => {
    const [ana] = pessoas("ana") as [Pessoa];
    const abre = vi.fn(ana.abreMicrofone);
    ana.abreMicrofone = abre;
    const recusa = Object.assign(new Error("cheio"), { code: "E_CHANNEL_FULL" });
    vi.spyOn(sala, "entrou").mockRejectedValueOnce(recusa);
    await expect(termina(ana.entra())).rejects.toBe(recusa);
    expect([abre.mock.calls.length, ana.malha.sessionId, ana.malha.entrando, ana.malha.microfone]).toEqual([0, null, false, null]);
    await termina(ana.entra());
    expect([abre.mock.calls.length, ana.malha.sessionId]).toEqual([1, "s1"]);
  });

  it("o que chegou durante uma entrada recusada não vale para a próxima", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    void ana.entra();
    await passa(100);
    vi.spyOn(sala, "entrou").mockImplementationOnce(async () => {
      // De uma conexão que se diz mais nova que qualquer outra.
      bia.malha.aplicarSinal({ peerKey: ana.chave, sdp: JSON.stringify({ tipo: "pede", de: "f".repeat(16) }) });
      throw new Error("cheio");
    });
    await expect(termina(bia.entra())).rejects.toThrow("cheio");
    void bia.entra();
    expect(await ate("se ouvem", () => ana.ouve(bia) && bia.ouve(ana), 3_000)).toBeLessThan(500);
  });

  it("já se ouve a sala enquanto o sistema pergunta pelo microfone, e quem abre depois é ouvida", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    let deixa: (f: Fluxo) => void = () => undefined;
    ana.abreMicrofone = () => new Promise((r) => (deixa = r));
    void ana.entra();
    void bia.entra();
    await ate("Ana ouve", () => ana.ouve(bia), 1_000);
    await passa(3_000);
    expect(bia.ouve(ana)).toBe(false);
    deixa(new Fluxo([new Trilha("audio", "o que ela permitiu")]));
    expect(await ate("Bia ouve", () => bia.ouve(ana), 1_000)).toBeLessThan(200);
  });

  it("o que chega enquanto o núcleo responde espera: a lista de antes não vale, e os recados valem depois da resposta", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    void ana.entra();
    await passa(100);
    // Bia pede para entrar, e a resposta demora: a oferta de Ana chega antes.
    const { entrou } = sala;
    vi.spyOn(sala, "entrou").mockImplementationOnce(async (p) => {
      const r = await entrou.call(sala, p);
      await new Promise((ok) => setTimeout(ok, 400));
      return r;
    });
    void bia.entra();
    await passa(300);
    expect([bia.malha.entrando, bia.malha.sessionId]).toEqual([true, null]);
    expect(sala.recados.some((r) => r.para === "bia" && r.tipo === "oferta")).toBe(true);
    bia.malha.aplicarRoster([{ keyHex: chaveDe("caio") }]);
    expect([bia.malha.pares(), semLigacao().filter((d) => d === "bia")]).toEqual([[], []]);
    // A oferta que já estava aqui é respondida na hora, sem ir e voltar por outra.
    sala.fio = () => [300];
    await ate("Bia responde", () => sala.recados.some((r) => r.de === "bia" && r.tipo === "resposta"), 250);
    await ate("se ouvem", () => ana.ouve(bia) && bia.ouve(ana), 1_000);
    expect(bia.malha.pares()).toEqual([ana.chave]);
  });

  it("quem é atropelada na entrada não deixa nada aberto: vale o último pedido", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    const mics = [microfone("primeiro"), microfone("segundo"), microfone("terceiro")];
    let vez = 0;
    ana.abreMicrofone = () => mics[vez++]!.abre();
    void bia.entra();
    const entrou = vi.spyOn(sala, "entrou");
    // Três cliques seguidos, e o último é sair.
    void ana.entra();
    await passa(1);
    void ana.entra();
    void ana.malha.sair();
    await passa(1_000);
    expect([ana.malha.sessionId, ana.malha.microfone, semLigacao().includes("ana"), sala.dentro()]).toEqual([null, null, false, [bia]]);
    // O microfone nem chegou a ser pedido, e o segundo pedido não foi ao núcleo.
    expect([vez, entrou.mock.calls.filter(([p]) => p === ana).length]).toEqual([0, 1]);
    // Sair e entrar de novo, sem esperar.
    void ana.entra();
    void ana.malha.sair();
    await termina(ana.entra());
    await ate("se ouvem", () => ana.ouve(bia) && bia.ouve(ana), 1_000);
    expect(mics.slice(0, vez).filter((m) => m.trilha.readyState === "live").length).toBe(1);
  });

  it("um microfone que só abre depois de ela sair é solto na hora", async () => {
    const [ana] = pessoas("ana") as [Pessoa];
    let deixa: (f: Fluxo) => void = () => undefined;
    ana.abreMicrofone = () => new Promise((r) => (deixa = r));
    await termina(ana.entra());
    await ana.sai();
    const tarde = new Trilha("audio", "tarde");
    deixa(new Fluxo([tarde]));
    await passa(50);
    expect([tarde.readyState, ana.malha.microfone, ana.malha.streamLocal]).toEqual(["ended", null, null]);
  });
});

describe("sair", () => {
  it("fecha as ligações e o microfone, conta que cada pessoa se foi, e diz ao núcleo de que sessão saiu", async () => {
    const [ana, bia, caio] = (await todos("ana", "bia", "caio")) as [Pessoa, Pessoa, Pessoa];
    const mic = manda(ana, 0)[0] as Trilha;
    const saiu = vi.spyOn(sala, "saiu");
    const relogios = vi.getTimerCount();
    await ana.sai();
    // O dela parou; e os outros dois ficam sabendo.
    expect(vi.getTimerCount()).toBe(relogios - 1 + 2);
    expect(saiu).toHaveBeenCalledExactlyOnceWith(ana);
    expect([ana.malha.sessionId, ana.malha.pares(), mic.readyState, semLigacao().includes("ana")]).toEqual([null, [], "ended", false]);
    expect(ana.historia.slice(-2).sort()).toEqual(["bia: closed", "caio: closed"]);
    await passa(100);
    expect([bia.malha.pares(), bia.ouve(caio)]).toEqual([[caio.chave], true]);
    // Recado e lista que ainda estavam a caminho não abrem nada.
    ana.malha.aplicarSinal({ peerKey: bia.chave, sdp: JSON.stringify({ tipo: "pede", de: "f".repeat(16) }) });
    ana.malha.aplicarRoster([{ keyHex: bia.chave }]);
    expect(ana.malha.pares()).toEqual([]);
  });

  it("o núcleo que não responde à saída não prende ninguém na sala", async () => {
    const [ana] = (await todos("ana", "bia")) as [Pessoa];
    vi.spyOn(sala, "saiu").mockImplementationOnce(() => {
      throw new Error("caiu");
    });
    await ana.sai();
    expect(ana.malha.sessionId).toBeNull();
  });

  it("entrar de novo começa do zero, sem se despedir, e a câmera já ligada vai junto", async () => {
    const [ana, bia] = (await todos("ana", "bia")) as [Pessoa, Pessoa];
    const cam = new Trilha("video", "câmera");
    await ana.camera(cam);
    await ate("Bia vê", () => bia.ve(ana), 2_000);
    const saiu = vi.spyOn(sala, "saiu");
    const antes = sala.internet.de("ana").map((pc) => pc.id);
    await termina(ana.entra());
    await ate("se ouvem e se veem", () => ana.ouve(bia) && bia.ouve(ana) && bia.ve(ana), 3_000);
    expect(saiu).not.toHaveBeenCalled();
    expect(sala.internet.de("ana").map((pc) => pc.id)).not.toEqual(antes);
    expect(bia.recebe(ana, 1)).toBe(cam);
  });
});

describe("quem está na chamada", () => {
  it("a de menor chave começa, seja como for que a chave venha escrita", () => {
    expect([souOIniciador("0a", "0B"), souOIniciador("0B", "0a"), souOIniciador("0A", "0a")]).toEqual([true, false, false]);
  });

  it("a lista liga quem chega e solta quem sai, e a própria pessoa nela não conta", async () => {
    const [joana, lia] = (await todos("joana", "lia")) as [Pessoa, Pessoa];
    const nina = sala.pessoa("nina");
    void nina.entra();
    await ate("Nina chega", () => joana.ouve(nina) && lia.ouve(nina) && nina.ouve(joana) && nina.ouve(lia), 1_000);
    expect(joana.malha.pares()).toEqual([lia.chave, nina.chave]);
    const historia = joana.historia.length;
    joana.malha.aplicarRoster([joana, lia, nina].map((p) => ({ keyHex: p.chave.toUpperCase() })));
    expect(joana.historia.length).toBe(historia);
    await nina.sai();
    await passa(100);
    expect([joana.malha.pares(), joana.historia.at(-1), joana.ouve(lia)]).toEqual([[lia.chave], "nina: closed", true]);
  });

  it("de quem não está na lista não se aceita recado nenhum", async () => {
    const [ana, bia] = (await todos("ana", "bia")) as [Pessoa, Pessoa];
    const antes = [semLigacao().length, sala.recados.length];
    const oferta = sala.recados.find((r) => r.tipo === "oferta")?.corpo;
    ana.malha.aplicarSinal({ peerKey: chaveDe("duda"), sdp: JSON.stringify(oferta) });
    bia.malha.aplicarSinal({ peerKey: chaveDe("duda"), sdp: JSON.stringify(oferta) });
    await passa(500);
    expect([semLigacao().length, sala.recados.length]).toEqual(antes);
  });

  it("quem ficou fora do ar é procurada assim que volta, e não na próxima tentativa", async () => {
    const [ana, bia] = (await todos("ana", "bia")) as [Pessoa, Pessoa];
    sala.internet.direto("ana", "bia", "nada");
    sala.rede(bia, false);
    await passa(40_000);
    expect(ana.estados.get("bia")).toBe("failed");
    sala.rede(bia, true);
    expect(await ate("voltam", () => ana.ouve(bia) && bia.ouve(ana), 20_000)).toBeLessThan(3_000);
  });

  it.each([70_000, 80_000, 90_000, 100_000])("e basta a lista dizer que ela voltou, seja quando for (%i ms)", async (ms) => {
    const [ana, bia] = (await todos("ana", "bia")) as [Pessoa, Pessoa];
    // A rede do meio cai. Nenhum dos dois computadores perde a sua, e por isso nenhum percebe quando ela volta.
    const volta = (tem: boolean): void => {
      sala.internet.direto("ana", "bia", tem ? "casa" : "nada");
      sala.fio = () => (tem ? [15] : []);
      for (const [a, b] of [[ana, bia], [bia, ana]] as const) {
        a.malha.aplicarRoster([{ keyHex: b.chave, muted: false, ...(tem ? {} : { semSinal: true }) }]);
      }
    };
    sala.internet.mudos.add(sala.internet.turn("ana")).add(sala.internet.turn("bia"));
    volta(false);
    await passa(ms);
    expect(ana.estados.get("bia")).toBe("failed");
    volta(true);
    expect(await ate("voltam", () => ana.ouve(bia) && bia.ouve(ana), 40_000)).toBeLessThan(400);
  });
});

describe("quando ninguém liga", () => {
  /** Ninguém alcança ninguém, a não ser pelos recados. */
  function semCaminho(...nomes: string[]): void {
    for (const a of nomes) {
      sala.internet.mudos.add(sala.internet.turn(a));
      for (const b of nomes) if (a < b) sala.internet.direto(a, b, "nada");
    }
  }

  it("vinte segundos depois ela diz por quê, uma vez só, e segue tentando", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    semCaminho("ana", "bia");
    void ana.entra();
    void bia.entra();
    await passa(19_000);
    expect(ana.falhas).toEqual([]);
    await passa(60_000);
    expect(ana.falhas).toEqual(["sem-caminho"]);
    sala.internet.mudos.clear();
    await ate("se ouvem", () => ana.ouve(bia) && bia.ouve(ana), 40_000);
    expect(ana.falhas).toEqual(["sem-caminho"]);
  });

  it("a outra que não responde é outra história, e a falta de rede, outra", async () => {
    const [ana] = pessoas("ana", "bia") as [Pessoa];
    sala.fio = () => [];
    void ana.entra();
    void sala.comChave(chaveDe("bia")).entra();
    await passa(25_000);
    expect(ana.falhas).toEqual(["sem-resposta"]);
    await ana.sai();
    sala.internet.semRede.add("ana");
    void ana.entra();
    await passa(25_000);
    expect(ana.falhas).toEqual(["sem-resposta", "sem-rede"]);
  });

  it("sozinha na sala não há falha, por mais que espere, e ficar sozinha de novo também não é uma", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    void ana.entra();
    await passa(60_000);
    semCaminho("ana", "bia");
    void bia.entra();
    await passa(10_000);
    await bia.sai();
    await passa(60_000);
    expect(ana.falhas).toEqual([]);
  });

  it("enquanto a que acabou de chegar ainda pode ligar, ainda não há falha", async () => {
    const [ana, bia, caio] = pessoas("ana", "bia", "caio") as [Pessoa, Pessoa, Pessoa];
    semCaminho("ana", "bia", "caio");
    void ana.entra();
    void bia.entra();
    await passa(12_000);
    void caio.entra();
    await passa(12_000);
    expect([ana.estados.get("bia"), ana.falhas]).toEqual(["failed", []]);
    await passa(12_000);
    expect(ana.falhas).toEqual(["sem-caminho"]);
  });

  it("nem depois de uma ligação que houve e caiu: daí em diante, quem está sem conexão aparece no quadro", async () => {
    const [ana, bia] = (await todos("ana", "bia")) as [Pessoa, Pessoa];
    semCaminho("ana", "bia");
    await passa(60_000);
    expect([ana.estados.get("bia"), ana.falhas, bia.falhas]).toEqual(["failed", [], []]);
  });

  it("ligada a uma pessoa, a que não liga aparece só no quadro dela", async () => {
    const [ana, bia, caio] = pessoas("ana", "bia", "caio") as [Pessoa, Pessoa, Pessoa];
    sala.internet.uniduni("ana", "caio", false);
    sala.internet.direto("ana", "caio", "nada");
    sala.internet.mudos.add(sala.internet.turn("bia"));
    for (const p of [ana, bia, caio]) void p.entra();
    await passa(30_000);
    expect([ana.falhas, ana.estados.get("bia"), ana.estados.get("caio"), caio.falhas.length]).toEqual([[], "connected", "failed", 0]);
    expect(caio.ouve(bia)).toBe(true);
  });
});

describe("o microfone", () => {
  it("poupa a cópia de quem ensurdeceu sem cortar a voz para os outros", async () => {
    const [ana, bia, caio] = (await todos("ana", "bia", "caio")) as [Pessoa, Pessoa, Pessoa];
    const anunciar = (deafened: boolean) =>
      ana.malha.aplicarRoster([{ keyHex: bia.chave, deafened }, { keyHex: caio.chave }]);
    anunciar(true);
    await passa(500);
    expect([ana.malha.ouvintes, bia.ouve(ana), caio.ouve(ana)]).toEqual([1, false, true]);
    anunciar(false);
    await passa(500);
    expect([ana.malha.ouvintes, bia.ouve(ana), caio.ouve(ana)]).toEqual([2, true, true]);
  });

  it("sem ele a chamada segue só ouvindo, com o motivo, e escolher outro conserta", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    ana.abreMicrofone = () => Promise.reject(Object.assign(new Error("não"), { name: "NotAllowedError" }));
    void ana.entra();
    void bia.entra();
    await ate("Ana ouve", () => ana.ouve(bia), 1_000);
    expect(ana.historia).toContain("O sistema não autorizou o acesso ao microfone.");
    expect([ana.malha.microfone, ana.malha.vozAudivel, ana.malha.nivelDeVoz(), bia.ouve(ana)]).toEqual([null, false, null, false]);
    const { trilha, abre } = microfone("outro");
    ana.abreMicrofone = abre;
    await ana.malha.trocarMicrofone();
    await ate("Bia ouve", () => bia.recebe(ana, 0) === trilha, 500);
    expect(ana.malha.vozAudivel).toBe(true);
  });

  it("o que cai no meio da fala é dito, e a chamada continua", async () => {
    const [ana, bia] = (await todos("ana", "bia")) as [Pessoa, Pessoa];
    (manda(ana, 0)[0] as Trilha).acaba();
    await passa(100);
    expect(ana.historia.at(-1)).toBe("O microfone foi desconectado.");
    expect([manda(ana, 0), ana.malha.microfone, ana.ouve(bia)]).toEqual([[null], null, true]);
  });

  it("trocar troca o que vai a todos e fecha o de antes; se o novo não abre, o de antes fica", async () => {
    const [ana] = (await todos("ana", "bia", "caio")) as [Pessoa];
    const antes = manda(ana, 0)[0] as Trilha;
    const { trilha: novo, abre } = microfone("novo");
    ana.abreMicrofone = abre;
    await ana.malha.trocarMicrofone();
    expect([manda(ana, 0), antes.readyState, novo.readyState]).toEqual([[novo, novo], "ended", "live"]);
    ana.abreMicrofone = () => Promise.reject(Object.assign(new Error("não"), { name: "NotReadableError" }));
    await expect(ana.malha.trocarMicrofone()).rejects.toMatchObject({ name: "NotReadableError" });
    expect([manda(ana, 0), novo.readyState]).toEqual([[novo, novo], "live"]);
  });

  it("fora de uma chamada nenhum abre", async () => {
    const [ana] = (await todos("ana", "bia")) as [Pessoa];
    await ana.sai();
    const abre = vi.fn(ana.abreMicrofone);
    ana.abreMicrofone = abre;
    await ana.malha.trocarMicrofone();
    expect([abre.mock.calls.length, ana.malha.microfone, ana.malha.streamLocal]).toEqual([0, null, null]);
    // Nem a música: nenhum misturador fica montado à toa.
    const contexto = vi.fn(() => null);
    const nada = async (): Promise<never> => Promise.reject(new Error("não era para pedir"));
    const parada = new MalhaDeVoz(
      { join: nada, leave: nada, signal: nada, caminhos: nada },
      { capturar: nada, conexao: () => ({}) as RTCPeerConnection },
      { aoFalhar: () => undefined, aoMudarPar: () => undefined, aoChegarAudio: () => undefined },
      { contexto },
    );
    expect(parada.ativarMusica(new Fluxo([new Trilha("audio")]) as unknown as MediaStream)).toBe(false);
    expect(contexto).not.toHaveBeenCalled();
  });

  it("calada, nada sai deste computador; e a que outros calaram não se abre daqui", async () => {
    const [ana, bia] = (await todos("ana", "bia")) as [Pessoa, Pessoa];
    const mic = manda(ana, 0)[0];
    ana.malha.definirMudo(true);
    await passa(500);
    expect([manda(ana, 0), bia.ouve(ana), ana.malha.vozAudivel]).toEqual([[null], false, false]);
    ana.malha.definirMudoImpositivo(true);
    ana.malha.definirMudo(false);
    await passa(500);
    expect([manda(ana, 0), bia.ouve(ana), ana.malha.vozAudivel]).toEqual([[null], false, false]);
    ana.malha.definirMudoImpositivo(false);
    expect(await ate("Bia ouve", () => bia.ouve(ana), 1_000)).toBeLessThan(150);
    expect(manda(ana, 0)).toEqual([mic]);
  });

  it("quem entra calada não manda nem o primeiro instante", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    ana.malha.definirMudo(true);
    void ana.entra();
    void bia.entra();
    await ate("Ana ouve", () => ana.ouve(bia), 1_000);
    await passa(1_000);
    expect(sala.internet.de("bia").map((pc) => pc.getTransceivers()[0]?.pacotes)).toEqual([0]);
  });
});

describe("a câmera", () => {
  const teto = (p: Pessoa): unknown[] => sala.internet.de(p.nome).map((pc) => pc.getTransceivers()[1]?.teto);

  it("vai a todos, e a quem chega depois, cabendo numa internet de casa", async () => {
    const [ana, bia] = (await todos("ana", "bia")) as [Pessoa, Pessoa];
    await ana.camera(new Trilha("video", "câmera"));
    await ate("Bia vê", () => bia.ve(ana), 2_000);
    expect(teto(ana)).toEqual([tetoDaCamera(1)]);
    const outros = pessoas("caio", "duda", "edu");
    for (const p of outros) void p.entra();
    await ate("todos veem", () => outros.every((p) => p.ve(ana)), 3_000);
    await passa(100);
    expect(teto(ana)).toEqual(Array(4).fill(tetoDaCamera(4)));
    await outros[0]!.sai();
    await passa(100);
    expect(teto(ana)).toEqual(Array(3).fill(tetoDaCamera(3)));
  });

  it("o que vai a cada um diminui com a sala, sem passar do que serve nem do que se vê", () => {
    const [uma, duas, quatro, oito, nove, muitas] = [0, 2, 4, 8, 9, 60].map(tetoDaCamera);
    expect(uma).toEqual({ maxBitrate: 1_200_000, scaleResolutionDownBy: 1 });
    expect([duas?.maxBitrate, quatro?.maxBitrate, oito?.maxBitrate]).toEqual([1_200_000, 1_000_000, 500_000]);
    expect(nove).toEqual({ maxBitrate: 444_444, scaleResolutionDownBy: 2 });
    expect(muitas?.maxBitrate).toBe(150_000);
  });

  it("ligada quase junto com a entrada, e desligada logo depois, não fica acesa para ninguém", async () => {
    const [ana, bia] = pessoas("ana", "bia") as [Pessoa, Pessoa];
    void ana.entra();
    void ana.camera(new Trilha("video", "câmera"));
    void bia.entra();
    await passa(40);
    await ana.camera(null);
    await passa(3_000);
    expect([manda(ana, 1), bia.recebe(ana, 1)]).toEqual([[null], null]);
  });
});

it("o que se pergunta de quem não está na chamada tem resposta", async () => {
  const [ana] = (await todos("ana", "bia")) as [Pessoa];
  const ninguem = chaveDe("zeca");
  expect(ana.malha.enviarTrilha(ninguem, new Trilha("video") as unknown as MediaStreamTrack)).toBeNull();
  expect(ana.malha.viaAjuda(ninguem)).toBe(false);
  ana.malha.rearmarVideo(ninguem, "camera");
});
