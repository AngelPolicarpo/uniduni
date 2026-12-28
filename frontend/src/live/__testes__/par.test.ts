/**
 * A ligação entre duas pessoas (§17.2–§17.4): como nasce, por onde passa, o que acontece quando cai, e o que vai por ela.
 * As malhas são de verdade; o navegador, a internet e o núcleo são de mentira (`testes/ligacaoDeMentira.ts`). As mesmas
 * coisas todas juntas, em ordem sorteada, estão em `chamada-caminhos.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ate, Fluxo, passa, Trilha, type Direto, type PcDeMentira } from "../../testes/ligacaoDeMentira";
import { Sala, type Pessoa, type Recado } from "../../testes/salaDeMentira";

let salas: Sala[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("MediaStream", Fluxo);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  // Em nenhum caminho se pede ao navegador o que ele recusaria.
  for (const s of salas) expect(s.internet.recusas).toEqual([]);
  for (const s of salas) s.fecha();
  salas = [];
  vi.useRealTimers();
});

function novaSala(a: ConstructorParameters<typeof Sala>[0] = {}): Sala {
  const s = new Sala(a);
  salas.push(s);
  return s;
}
/** Ana começa as ligações: a chave dela é a menor. */
function dupla(como: Direto = "casa", a: ConstructorParameters<typeof Sala>[0] = {}) {
  const sala = novaSala(a);
  sala.internet.direto("ana", "bia", como);
  return { sala, ana: sala.pessoa("ana"), bia: sala.pessoa("bia") };
}
const seOuvem = (a: Pessoa, b: Pessoa) => (): boolean => a.ouve(b) && b.ouve(a);
async function ligadas(como: Direto = "casa", a: ConstructorParameters<typeof Sala>[0] = {}) {
  const d = dupla(como, a);
  void d.ana.entra();
  void d.bia.entra();
  await ate("se ouvem", seOuvem(d.ana, d.bia), 1_000);
  // O que ainda ia de um lado para o outro chega.
  await passa(1_200);
  return d;
}
/** A conexão de uma pessoa, quando só há uma. */
function pcDe(p: Pessoa): PcDeMentira {
  const [pc, ...mais] = p.sala.internet.de(p.nome);
  expect(mais).toEqual([]);
  return pc as PcDeMentira;
}
const saindo = (p: Pessoa, linha: number): Trilha | null => pcDe(p).getTransceivers()[linha]?.sender.track ?? null;
const cam = (nome = "câmera"): Trilha => new Trilha("video", nome);
/** Nenhum servidor responde: cada uma só conhece o próprio endereço na rede de casa. */
function semServidores({ internet }: Sala): void {
  for (const nome of ["ana", "bia", "caio"]) internet.mudos.add(`stun:de-${nome}`).add(internet.turn(nome));
}
/** O caminho direto acaba, e só agora há como ir pelo Uniduni: sem procurar de novo, o navegador não tem para onde ir. */
function soProcurando({ internet }: Sala): void {
  internet.mudos.clear();
  internet.direto("ana", "bia", "nada");
}
const negociou = (sala: Sala): number => sala.recados.filter((r) => r.tipo === "oferta").length;

describe("ligar", () => {
  it.each([
    ["casa", "host"],
    ["internet", "srflx"],
    ["nada", "relay"],
  ] as const)("%s: se ouvem em meio segundo, por %s", async (como, tipo) => {
    const { ana, bia } = dupla(como);
    void ana.entra();
    void bia.entra();
    expect(await ate("se ouvem", seOuvem(ana, bia), 1_000)).toBeLessThan(500);
    expect([ana.caminho(bia), bia.caminho(ana)]).toEqual([tipo, tipo]);
    expect(ana.historia).toEqual(["bia: new", "bia: connected"]);
    expect(bia.recebe(ana, 0)?.label).toBe("microfone de ana");
  });

  it("uma só propõe, e a primeira oferta serve a qualquer conexão da outra; daí em diante se diz a qual", async () => {
    const { sala } = await ligadas("internet");
    const de = (nome: string) => sala.recados.filter((r) => r.de === nome);
    expect(de("ana").some((r) => r.tipo === "pede" || r.tipo === "resposta")).toBe(false);
    expect(de("bia").some((r) => r.tipo === "oferta")).toBe(false);
    const oferta = de("ana").find((r) => r.tipo === "oferta") as Recado;
    const resposta = de("bia").find((r) => r.tipo === "resposta") as Recado;
    expect(oferta.corpo).toMatchObject({ n: 1, li: 0 });
    expect(oferta.corpo["para"]).toBeUndefined();
    expect(resposta.corpo).toMatchObject({ n: 1, para: oferta.corpo["de"] });
  });

  it("sem resposta, a mesma oferta vai de novo, cada vez mais espaçada", async () => {
    const { sala, ana, bia } = dupla();
    const idas: Array<[number, unknown]> = [];
    sala.fio = (r) => {
      if (r.tipo === "oferta") idas.push([Date.now(), `${r.corpo["n"]} ${/ufrag:\S+/.exec(String(r.corpo["sdp"]))?.[0]}`]);
      return [];
    };
    void ana.entra();
    void bia.entra();
    await passa(12_500);
    expect(new Set(idas.map(([, qual]) => qual)).size).toBe(1);
    // Quem olha se é hora é a ronda, a cada meio segundo.
    const esperas = idas.map(([em], i) => em - (idas[i - 1]?.[0] ?? em)).slice(1);
    expect(esperas.length).toBe(4);
    for (const [i, pede] of [1_000, 2_000, 3_000, 3_000].entries()) {
      expect(esperas[i]).toBeGreaterThanOrEqual(pede);
      expect(esperas[i]).toBeLessThan(pede + 600);
    }
  });

  it.each(["pede", "oferta", "resposta", "enderecos"])("perder tudo o que é %s no primeiro segundo custa só esse segundo", async (tipo) => {
    for (const quem of ["ana", "bia"]) {
      const { sala, ana, bia } = dupla("internet");
      const comeco = Date.now();
      sala.fio = (r) => (r.tipo === tipo && r.de === quem && Date.now() - comeco < 900 ? [] : [10]);
      void ana.entra();
      void bia.entra();
      expect(await ate("se ouvem", seOuvem(ana, bia), 3_000)).toBeLessThan(1_800);
    }
  });

  it("em qualquer instante que ela peça de novo, a oferta repetida não engole os endereços que ainda não tinham ido", async () => {
    for (let atraso = 0; atraso <= 60; atraso += 3) {
      const { sala, ana, bia } = dupla("casa");
      // De cada lado há um endereço só: se ele não vai, nada o substitui.
      semServidores(sala);
      sala.fio = (r) => [r.tipo === "pede" ? atraso : 10];
      void ana.entra();
      void bia.entra();
      expect(await ate(`se ouvem, pedindo em ${atraso} ms`, seOuvem(ana, bia), 3_000)).toBeLessThan(500);
    }
  });

  it("um endereço que chega antes da descrição espera por ela, no começo e quando se procura outro caminho", async () => {
    const { sala, ana, bia } = dupla("internet");
    sala.fio = (r) => [r.tipo === "enderecos" ? 5 : 250];
    void ana.entra();
    void bia.entra();
    await ate("se ouvem", seOuvem(ana, bia), 1_000);
    await passa(1_000);
    sala.internet.direto("ana", "bia", "nada");
    await ate("param de se ouvir", () => !seOuvem(ana, bia)(), 1_000);
    expect(await ate("voltam", seOuvem(ana, bia), 10_000)).toBeLessThan(2_600);
  });

  it("a lista de servidores que não vem não segura a ligação de quem está na mesma casa", async () => {
    const { sala, ana, bia } = dupla("casa");
    sala.listaMs = 60_000;
    void ana.entra();
    void bia.entra();
    expect(await ate("se ouvem", seOuvem(ana, bia), 10_000)).toBeLessThan(4_500);
  });

  it("um recado que não saiu daqui vai de novo na próxima volta, e não na hora de repetir", async () => {
    const { sala, ana, bia } = dupla("casa");
    sala.internet.uniduni("ana", "bia", false);
    void ana.entra();
    void bia.entra();
    await passa(4_000);
    expect(sala.recados.every((r) => !r.saiu)).toBe(true);
    // Os endereços também: a cada volta, todos.
    const lotes = sala.recados.filter((r) => r.de === "ana" && r.tipo === "enderecos").map((r) => (r.corpo["c"] as unknown[]).length);
    expect(lotes.filter((n) => n === Math.max(...lotes)).length).toBeGreaterThan(5);
    sala.internet.uniduni("ana", "bia", true);
    expect(await ate("se ouvem", seOuvem(ana, bia), 3_000)).toBeLessThan(900);
  });
});

describe("os servidores de fora", () => {
  const comFora = (pc: PcDeMentira | undefined): boolean => JSON.stringify(pc?.getConfiguration()).includes("stun:fora");
  const pediu = (p: Pessoa): boolean => p.sala.internet.de(p.nome).some(comFora);

  it("ficam de fora enquanto alguém da chamada diz a cada um como ele é visto", async () => {
    const { ana, bia } = await ligadas("internet");
    await passa(20_000);
    expect([pediu(ana), pediu(bia)]).toEqual([false, false]);
  });

  it("entram desde o começo se ninguém daqui sabe dizer", async () => {
    const { sala, ana, bia } = dupla("internet");
    sala.abertos = [];
    void ana.entra();
    void bia.entra();
    expect(await ate("se ouvem", seOuvem(ana, bia), 3_000)).toBeLessThan(600);
  });

  it("entram em três segundos se quem sabia não responde, e daí em diante já se começa com eles", async () => {
    const { sala, ana, bia } = dupla("internet");
    semServidores(sala);
    void ana.entra();
    void bia.entra();
    const levou = await ate("se ouvem", seOuvem(ana, bia), 10_000);
    expect(levou).toBeGreaterThan(2_400);
    expect(levou).toBeLessThan(4_500);
    const caio = sala.pessoa("caio");
    sala.internet.direto("ana", "caio", "internet");
    sala.internet.direto("bia", "caio", "internet");
    void caio.entra();
    await passa(100);
    for (const p of [ana, bia]) expect(comFora(sala.internet.de(p.nome).at(-1))).toBe(true);
    expect(await ate("ouvem Caio", () => ana.ouve(caio) && bia.ouve(caio), 10_000)).toBeLessThan(4_500);
  });

  it("ligou por outro caminho, eles só entram se nem o endereço se achou", async () => {
    const { sala, ana, bia } = dupla("nada");
    void ana.entra();
    void bia.entra();
    await ate("se ouvem", seOuvem(ana, bia), 1_000);
    await passa(20_000);
    // O endereço, a outra disse: um servidor de fora diria o mesmo.
    expect([pediu(ana), pediu(bia)]).toEqual([false, false]);
    expect(negociou(sala)).toBeLessThan(4);
  });
});

describe("quem ajuda", () => {
  async function pelaAjuda() {
    const d = dupla("nada");
    const caio = d.sala.pessoa("caio");
    d.sala.internet.uniduni("ana", "bia", false);
    for (const p of [d.ana, d.bia, caio]) void p.entra();
    await ate("se ouvem", seOuvem(d.ana, d.bia), 2_000);
    await passa(3_000);
    return { ...d, caio };
  }

  it("sem caminho entre as duas, a voz e a câmera passam por quem está ligado às duas; a tela, não", async () => {
    const { ana, bia, caio } = await pelaAjuda();
    expect([ana.malha.viaAjuda(bia.chave), ana.malha.viaAjuda(caio.chave)]).toEqual([true, false]);
    await ana.camera(cam());
    await ana.apresenta(new Trilha("video", "tela"));
    await ate("a câmera chega", () => bia.ve(ana) && caio.ve(ana), 2_000);
    await ate("a tela chega a quem está ligado direto", () => caio.ve(ana, "tela"), 2_000);
    await passa(5_000);
    expect(bia.ve(ana, "tela")).toBe(false);
  });

  it("quando as duas se ligam, ela é solta em segundos, sem a voz parar, e a tela passa a ir", async () => {
    const { sala, ana, bia } = await pelaAjuda();
    await ana.apresenta(new Trilha("video", "tela"));
    sala.uniduni(ana, bia, true);
    let calou = 0;
    const levou = await ate("solta", () => {
      if (!seOuvem(ana, bia)()) calou++;
      return !ana.malha.viaAjuda(bia.chave) && !bia.malha.viaAjuda(ana.chave);
    }, 10_000);
    expect(levou).toBeLessThan(3_000);
    expect(calou).toBe(0);
    await ate("a tela chega", () => bia.ve(ana, "tela"), 3_000);
  });

  it("nem por um instante a tela vai por ela: o caminho de antes segue em uso até haver outro", async () => {
    const { sala, ana, bia } = await pelaAjuda();
    await ana.apresenta(new Trilha("video", "tela"));
    // As conexões das duas voltam, mas por elas não se passa: soltar quem ajuda não dá certo.
    sala.internet.mudos.add(sala.internet.turn("ana")).add(sala.internet.turn("bia"));
    sala.uniduni(ana, bia, true);
    const antes = negociou(sala);
    for (let s = 0; s < 120; s++) {
      await passa(1_000);
      expect([bia.ve(ana, "tela"), seOuvem(ana, bia)()], `aos ${s} s`).toEqual([false, true]);
    }
    // E cada tentativa demora mais que a anterior, mas não se desiste.
    expect(negociou(sala) - antes).toBeLessThan(10);
    sala.internet.mudos.clear();
    await ate("solta", () => bia.ve(ana, "tela"), 65_000);
  });

  it("sem ter por onde mais ir, não se tenta soltá-la", async () => {
    const { sala, ana, bia } = await pelaAjuda();
    const antes = negociou(sala);
    await passa(90_000);
    expect([negociou(sala), seOuvem(ana, bia)()]).toEqual([antes, true]);
  });

  it.each([true, false])("quem estava sem caminho nenhum fala em um segundo assim que chega alguém ligado às duas (os recados já chegavam: %s)", { timeout: 20_000 }, async (genteFora) => {
    // Em qualquer ponto da espera pela próxima tentativa.
    for (let espera = 21_000; espera < 60_000; espera += 3_100) {
      const { sala, ana, bia } = dupla("nada");
      sala.genteFora = genteFora;
      sala.internet.uniduni("ana", "bia", false);
      void ana.entra();
      void bia.entra();
      await passa(espera);
      expect(ana.estados.get("bia")).toBe("failed");
      void sala.pessoa("caio").entra();
      expect(await ate(`se ouvem, aos ${espera} ms`, seOuvem(ana, bia), 10_000)).toBeLessThan(1_500);
      sala.fecha();
    }
  });

  it("a pergunta que já estava no ar quando ela chegou é de antes dela: faz-se outra", { timeout: 20_000 }, async () => {
    // As perguntas saem de três em três segundos, e cada uma demora.
    for (let fase = 0; fase < 3_000; fase += 250) {
      const { sala, ana, bia } = dupla("nada");
      sala.genteFora = true;
      sala.listaMs = 400;
      sala.internet.uniduni("ana", "bia", false);
      void ana.entra();
      void bia.entra();
      await passa(21_000 + fase);
      void sala.pessoa("caio").entra();
      expect(await ate(`se ouvem, em ${fase} ms`, seOuvem(ana, bia), 10_000)).toBeLessThan(2_300);
      sala.fecha();
    }
  });

  // Entre os vinte e os vinte e nove segundos cada uma das duas tenta de novo, e uma delas recomeça a conexão.
  it.each([
    { oQue: "o núcleo responde logo", listaMs: 5, fio: 80, folga: 50, de: 19_600, ate: 28_000, cada: 55 },
    { oQue: "o núcleo demora", listaMs: 300, fio: 80, folga: 100, de: 20_700, ate: 21_300, cada: 40 },
    { oQue: "o núcleo demora, e os recados também", listaMs: 300, fio: 200, folga: 250, de: 27_500, ate: 28_700, cada: 40 },
    { oQue: "o núcleo demora muito", listaMs: 600, fio: 80, folga: 100, de: 22_200, ate: 22_800, cada: 40 },
  ])("chegue ela em que instante chegar, mesmo com outra tentativa já saindo, se ouvem no mesmo tempo: $oQue", { timeout: 20_000 }, async ({ listaMs, fio, folga, de, ate: fim, cada }) => {
    const chegandoAos = async (ms: number): Promise<number> => {
      const { sala, ana, bia } = dupla("nada");
      sala.genteFora = true;
      sala.listaMs = listaMs;
      sala.fio = () => [fio];
      sala.internet.uniduni("ana", "bia", false);
      void ana.entra();
      void bia.entra();
      await passa(ms);
      void sala.pessoa("caio").entra();
      const levou = await ate(`se ouvem, com ela aos ${ms} ms`, seOuvem(ana, bia), 8_000);
      sala.fecha();
      return levou;
    };
    const longeDeTodas = await chegandoAos(10_000);
    // Quem pergunta uma vez espera a resposta uma vez: antes da oferta, nela e na resposta a ela.
    expect(longeDeTodas).toBeLessThanOrEqual(400 + 3 * listaMs + 4 * fio);
    for (let ms = de; ms < fim; ms += cada) expect(await chegandoAos(ms), `aos ${ms} ms`).toBeLessThanOrEqual(longeDeTodas + folga);
  });

  it("quem chega no começo, quando só por ela há caminho, serve logo que a primeira tentativa teve o seu tempo", async () => {
    for (const quando of [100, 700, 1_300, 1_900]) {
      const { sala, ana, bia } = dupla("nada");
      sala.internet.uniduni("ana", "bia", false);
      void ana.entra();
      void bia.entra();
      await passa(quando);
      void sala.pessoa("caio").entra();
      expect(quando + (await ate("se ouvem", seOuvem(ana, bia), 10_000))).toBeLessThan(3_300);
      sala.fecha();
    }
  });

  it("quem chega no começo da primeira tentativa não a atrapalha", async () => {
    for (const como of ["casa", "internet", "nada"] as const) {
      const { sala, ana, bia } = dupla(como);
      void ana.entra();
      void bia.entra();
      await passa(60);
      void sala.pessoa("caio").entra();
      await ate("se ouvem", seOuvem(ana, bia), 1_000);
      await passa(1_500);
      expect(sala.recados.filter((r) => r.tipo === "oferta" && r.de === "ana" && r.para === "bia" && r.corpo["n"] !== 1)).toEqual([]);
    }
  });
});

describe("cair e voltar", () => {
  it("o caminho que morre no meio da fala é trocado em três segundos, e a tela diz que caiu e que voltou", async () => {
    const { sala, ana, bia } = await ligadas("internet");
    sala.internet.direto("ana", "bia", "nada");
    await ate("param de se ouvir", () => !ana.ouve(bia) && !bia.ouve(ana), 1_000);
    expect(await ate("voltam", seOuvem(ana, bia), 10_000)).toBeLessThan(3_000);
    await passa(500);
    for (const [eu, ela] of [[ana, "bia"], [bia, "ana"]] as const) {
      expect(eu.historia.slice(-2)).toEqual([`${ela}: disconnected`, `${ela}: connected`]);
    }
    // Sem deixar a conexão de antes: quem procura outro caminho não recomeça.
    expect(sala.internet.pcs.size).toBe(2);
  });

  it("quem se cala não caiu, nem num computador em que nada toca", async () => {
    const { sala, ana, bia } = await ligadas();
    sala.internet.semSaida.add("ana");
    const antes = [ana.historia.length, bia.historia.length, negociou(sala)];
    await passa(5_000);
    // Em qualquer ponto entre uma ronda e a próxima.
    for (const p of [bia, ana, bia, ana, bia, ana, bia, ana]) {
      p.muda(true);
      await passa(4_060);
      // A lista diz que ela abriu o microfone, e ele ainda leva um instante para abrir.
      p.muda(false);
      await passa(1);
      const mic = saindo(p, 0) as Trilha;
      mic.parada = true;
      await passa(1_400);
      mic.parada = false;
      // E a voz que falha por um segundo ainda não é uma queda.
      await passa(3_000);
      mic.parada = true;
      await passa(900);
      mic.parada = false;
      await passa(2_000);
    }
    await passa(5_000);
    expect(seOuvem(ana, bia)()).toBe(true);
    expect([ana.historia.length, bia.historia.length, negociou(sala)]).toEqual(antes);
  });

  it("um microfone que trava sem avisar faz procurar outro caminho uma vez, e não para sempre", async () => {
    const { sala, ana, bia } = await ligadas("internet");
    for (const nome of ["ana", "bia"]) sala.internet.mudos.add(sala.internet.turn(nome));
    const mic = saindo(bia, 0) as Trilha;
    const antes = [negociou(sala), ana.historia.length] as const;
    mic.parada = true;
    await passa(60_000);
    expect(negociou(sala) - antes[0]).toBe(1);
    expect(ana.historia.slice(antes[1])).toEqual(["bia: disconnected", "bia: connected"]);
    // Volta a mandar, e tudo recomeça a valer: a queda seguinte é notada pela voz, e só pela dela.
    mic.parada = false;
    ana.muda(true);
    await passa(1_000);
    soProcurando(sala);
    await ate("Ana deixa de ouvir", () => !ana.ouve(bia), 1_000);
    expect(await ate("volta", () => ana.ouve(bia), 10_000)).toBeLessThan(3_000);
  });

  it("e se o caminho morre com o microfone dela travado, quem nota é o navegador", async () => {
    const { sala, ana, bia } = await ligadas("internet");
    for (const nome of ["ana", "bia"]) sala.internet.mudos.add(sala.internet.turn(nome));
    (saindo(bia, 0) as Trilha).parada = true;
    ana.muda(true);
    await passa(60_000);
    soProcurando(sala);
    // Seis segundos do navegador, e nem um a mais.
    expect(await ate("Ana tem outro caminho", () => ana.caminho(bia) === "relay", 20_000)).toBeLessThan(7_200);
  });

  it("onde nada toca, a queda ainda é notada pelos pacotes", async () => {
    const { sala, ana, bia } = await ligadas("internet");
    sala.internet.semSaida.add("ana");
    bia.muda(false);
    ana.muda(true);
    await passa(1_000);
    sala.internet.direto("ana", "bia", "nada");
    // Bia nada espera de quem está calada: quem nota é Ana.
    expect(await ate("volta", () => ana.recebe(bia, 0) !== null && ana.caminho(bia) === "relay", 10_000)).toBeLessThan(4_000);
  });

  it("entre duas caladas é o navegador que nota, e as duas voltam a estar ligadas antes de falar", async () => {
    const { sala, ana, bia } = await ligadas("internet");
    ana.muda(true);
    bia.muda(true);
    await passa(1_000);
    sala.internet.direto("ana", "bia", "nada");
    await passa(12_000);
    expect([ana.caminho(bia), ana.estados.get("bia"), bia.estados.get("ana")]).toEqual(["relay", "connected", "connected"]);
    ana.muda(false);
    expect(await ate("Bia ouve Ana", () => bia.ouve(ana), 2_000)).toBeLessThan(300);
  });

  /** Quanto tempo as duas ficam sem se ouvir, daqui a `ms`. */
  async function silencio(a: Pessoa, b: Pessoa, ms: number): Promise<number> {
    let calou = 0;
    for (let i = 0; i < ms; i += 50) {
      await passa(50);
      if (!seOuvem(a, b)()) calou += 50;
    }
    expect(seOuvem(a, b)()).toBe(true);
    return calou;
  }

  it("a conexão do Uniduni por onde a voz passava cai, e quem ajuda entra sem esperar a voz parar", async () => {
    const { sala, ana, bia } = dupla("nada");
    const caio = sala.pessoa("caio");
    for (const p of [ana, bia, caio]) void p.entra();
    await ate("se ouvem", seOuvem(ana, bia), 2_000);
    await passa(2_000);
    sala.uniduni(ana, bia, false);
    expect(await silencio(ana, bia, 5_000)).toBeLessThan(300);
    expect([ana.malha.viaAjuda(bia.chave), bia.malha.viaAjuda(ana.chave)]).toEqual([true, true]);
    // E quando é a conexão com quem ajuda que cai, outra pessoa toma o lugar dela.
    const duda = sala.pessoa("duda");
    void duda.entra();
    await ate("Duda chega", () => ana.ouve(duda) && bia.ouve(duda), 1_000);
    await passa(3_000);
    sala.uniduni(bia, caio, false);
    expect(await silencio(ana, bia, 8_000)).toBeLessThan(1_500);
    expect(ana.malha.viaAjuda(bia.chave)).toBe(true);
  });

  it("e se a voz vai direto, a conexão do Uniduni que cai não mexe em nada", async () => {
    const { sala, ana, bia } = await ligadas("internet");
    const antes = negociou(sala);
    sala.uniduni(ana, bia, false);
    expect(await silencio(ana, bia, 5_000)).toBe(0);
    expect([negociou(sala) - antes, ana.historia.at(-1)]).toEqual([0, "bia: connected"]);
  });

  it("aos vinte segundos sem ligação a tela diz que não há, e não pisca a cada tentativa; e a volta ainda acontece", async () => {
    const { sala, ana, bia } = await ligadas("internet");
    sala.rede(bia, false);
    await passa(60_000);
    expect(ana.historia.slice(-2)).toEqual(["bia: disconnected", "bia: failed"]);
    sala.rede(bia, true);
    expect(await ate("voltam", seOuvem(ana, bia), 10_000)).toBeLessThan(2_500);
    await passa(500);
    expect(ana.historia.at(-1)).toBe("bia: connected");
  });

  it("quem nunca se ligou fica conectando, e depois sem conexão", async () => {
    const { sala, ana, bia } = dupla("nada");
    for (const nome of ["ana", "bia"]) sala.internet.mudos.add(sala.internet.turn(nome));
    void ana.entra();
    void bia.entra();
    await passa(19_000);
    expect(ana.historia).toEqual(["bia: new"]);
    await passa(100_000);
    // Dois minutos depois ainda se tenta, a cada meio minuto.
    expect(ana.historia).toEqual(["bia: new", "bia: failed"]);
    sala.internet.mudos.clear();
    await ate("se ouvem", seOuvem(ana, bia), 35_000);
  });
});

describe("a outra ponta recomeça", () => {
  it.each(["ana", "bia"])("o app de %s morre e volta antes de a lista mudar: em meio segundo se ouvem de novo", async (quem) => {
    const { sala, ana, bia } = await ligadas("internet");
    const [morre, fica] = quem === "ana" ? [ana, bia] : [bia, ana];
    sala.some(morre);
    await passa(300);
    const outra = sala.pessoa(quem);
    void outra.entra();
    expect(await ate("se ouvem", seOuvem(outra, fica), 3_000)).toBeLessThan(700);
    await passa(5_000);
    expect(sala.internet.pcs.size).toBe(2);
    expect(fica.historia.at(-1)).toBe(`${quem}: connected`);
  });

  it("as duas recomeçam quase juntas, com os recados atrasados, e não ficam uma atrás da outra", async () => {
    for (let folga = -600; folga <= 600; folga += 75) {
      const { sala, ana, bia } = await ligadas("internet");
      let i = 0;
      sala.fio = () => [150 + ((i++ * 97) % 300)];
      const [primeira, segunda] = folga < 0 ? [ana, bia] : [bia, ana];
      void primeira.entra();
      await passa(Math.abs(folga));
      void segunda.entra();
      await passa(6_000);
      const [a, b] = [pcDe(ana).id, pcDe(bia).id];
      expect(seOuvem(ana, bia)(), `folga ${folga}`).toBe(true);
      await passa(8_000);
      expect([pcDe(ana).id, pcDe(bia).id], `folga ${folga}`).toEqual([a, b]);
    }
  });

  it("o que ainda chega de uma conexão que ela já trocou não derruba a nova; mas a mais nova que se calou perde a vez", async () => {
    const { ana, bia } = await ligadas();
    const antes = pcDe(ana).id;
    const pede = { peerKey: bia.chave, sdp: JSON.stringify({ tipo: "pede", de: "0000000000000001" }) };
    ana.malha.aplicarSinal(pede);
    await passa(1_000);
    expect(pcDe(ana).id).toBe(antes);
    // O relógio dela voltou, e o app também: o nome de agora é menor que o de antes.
    await passa(12_000);
    ana.malha.aplicarSinal(pede);
    await passa(100);
    expect(pcDe(ana).id).not.toBe(antes);
  });

  it("quem me fizesse recomeçar sem parar é atendida quatro vezes, e daí uma por segundo", async () => {
    const { sala, ana, bia } = await ligadas();
    const vistas = new Set<string>();
    sala.fio = () => [];
    for (let i = 0; i < 100; i++) {
      ana.malha.aplicarSinal({ peerKey: bia.chave, sdp: JSON.stringify({ tipo: "pede", de: `f${String(i).padStart(15, "0")}` }) });
      // Enquanto a minha não se prende a uma delas, a mesma oferta serve a todas.
      vistas.add(pcDe(ana).id);
      await passa(50);
    }
    expect(vistas.size).toBeLessThan(3);
  });

  it("nem quem responde é feita recomeçar sem parar", async () => {
    const { sala, ana, bia } = await ligadas();
    const { corpo } = sala.recados.find((r) => r.tipo === "oferta") as Recado;
    const vistas = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const outra = { ...corpo, de: `f${String(i).padStart(15, "0")}` };
      bia.malha.aplicarSinal({ peerKey: ana.chave, sdp: JSON.stringify(outra) });
      await passa(50);
      vistas.add(pcDe(bia).id);
    }
    expect(vistas.size).toBeGreaterThan(3);
    expect(vistas.size).toBeLessThan(10);
  });

  it("uma oferta feita à conexão que ela tinha não serve à nova, que pede outra na hora", async () => {
    const { sala, ana, bia } = await ligadas("internet");
    sala.some(bia);
    const volta = sala.pessoa("bia");
    // Ana ainda não sabe que é outra: o que a nova disse ao nascer se perdeu.
    let aVelha = -1;
    sala.fio = (r) => {
      if (aVelha < 0 && r.de === "ana" && r.tipo === "oferta" && r.corpo["para"] !== undefined) aVelha = sala.recados.length;
      return aVelha < 0 && r.de === "bia" ? [] : [10];
    };
    void volta.entra();
    await ate("Ana propõe à que acabou", () => aVelha >= 0, 5_000);
    expect(await ate("se ouvem", seOuvem(ana, volta), 3_000)).toBeLessThan(500);
    expect(sala.recados.slice(aVelha).find((r) => r.de === "bia" && r.tipo !== "enderecos")?.tipo).toBe("pede");
  });

});

describe("do outro lado há um app modificado", () => {
  it("uma imagem por uma linha a mais não aparece em lugar nenhum, e o resto da chamada segue", async () => {
    const { sala, ana, bia } = dupla();
    const { conexao } = sala.internet;
    vi.spyOn(sala.internet, "conexao").mockImplementation((dono, config) => {
      const pc = conexao.call(sala.internet, dono, config);
      // Logo depois das quatro que o app dela abre.
      if (dono === "ana") queueMicrotask(() => void pc.addTransceiver("video").sender.replaceTrack(cam("a mais")));
      return pc;
    });
    void ana.entra();
    void bia.entra();
    await ate("se ouvem", seOuvem(ana, bia), 1_000);
    await passa(3_000);
    expect(pcDe(bia).getTransceivers()[4]?.veio?.label).toBe("a mais");
    expect(bia.historia).toEqual(["ana: new", "ana: connected"]);
  });

  it("uma oferta com menos linhas não é respondida, e ninguém mais sente", async () => {
    const { sala, ana, bia } = dupla();
    const caio = sala.pessoa("caio");
    const { aplicarSinal } = bia.malha;
    vi.spyOn(bia.malha, "aplicarSinal").mockImplementation((a) => {
      const corta = a.peerKey === ana.chave && a.sdp !== undefined;
      aplicarSinal.call(bia.malha, corta ? { ...a, sdp: a.sdp!.replace(/(direcoes\W+)("\w+\W+"\w+)[^\]]*/, "$1$2\\\"") } : a);
    });
    for (const p of [ana, bia, caio]) void p.entra();
    await passa(30_000);
    expect(sala.recados.some((r) => r.de === "bia" && r.para === "ana" && r.tipo === "resposta")).toBe(false);
    expect([bia.estados.get("ana"), bia.falhas, bia.ouve(caio), caio.ouve(ana)]).toEqual(["failed", [], true, true]);
  });

  it.each([
    ["não é o que diz ser", "nada disso"],
    ["sem nome", JSON.stringify({ tipo: "pede" })],
    ["com um nome comprido", JSON.stringify({ tipo: "pede", de: "f".repeat(40) })],
    ["uma oferta sem número", JSON.stringify({ tipo: "oferta", de: "f".repeat(16), li: 0, sdp: "v=0" })],
    ["uma oferta que não diz o que leu", JSON.stringify({ tipo: "oferta", de: "f".repeat(16), n: 1, sdp: "v=0" })],
    ["uma resposta a ninguém", JSON.stringify({ tipo: "resposta", de: "f".repeat(16), n: 1, sdp: "v=0" })],
  ])("um recado %s não é lido", async (_o, sdp) => {
    const { sala, ana, bia } = await ligadas();
    const antes = [pcDe(ana).id, pcDe(bia).id, sala.recados.length];
    ana.malha.aplicarSinal({ peerKey: bia.chave, sdp });
    bia.malha.aplicarSinal({ peerKey: ana.chave, sdp });
    bia.malha.aplicarSinal({ peerKey: ana.chave, ice: sdp });
    await passa(1_000);
    expect([pcDe(ana).id, pcDe(bia).id, sala.recados.length]).toEqual(antes);
    expect(seOuvem(ana, bia)()).toBe(true);
  });
});

describe("a câmera e a tela, numa sala", () => {
  it("ligar, trocar e desligar mexem só no que vai na linha: nada se negocia, e a imagem aparece em um segundo", async () => {
    const { sala, ana, bia } = await ligadas();
    const antes = sala.recados.length;
    const [uma, outra] = [cam("uma"), cam("outra")];
    await ana.camera(uma);
    expect(await ate("Bia vê", () => bia.ve(ana), 3_000)).toBeLessThan(1_500);
    await ana.camera(outra);
    await passa(200);
    expect(bia.recebe(ana, 1)).toBe(outra);
    await ana.camera(null);
    await passa(600);
    expect([saindo(ana, 1), bia.recebe(ana, 1)]).toEqual([null, null]);
    // A linha segue de pé: a imagem que volta não faz o navegador avisar de novo, e aparece do mesmo jeito.
    await ana.camera(uma);
    expect(await ate("Bia vê de novo", () => bia.ve(ana), 3_000)).toBeLessThan(1_500);
    expect(sala.recados.length).toBe(antes);
  });

  it("quem chega com a câmera já ligada a manda na primeira oferta", async () => {
    const { sala, ana, bia } = dupla();
    await ana.camera(cam());
    void ana.entra();
    void bia.entra();
    await ate("Bia vê", () => bia.ve(ana), 1_500);
    expect(negociou(sala)).toBeLessThan(3);
  });

  it("quem tirou a tela da frente e a pede de novo a recebe; sem pedir, não se avisa a cada segundo", async () => {
    const { ana, bia } = await ligadas();
    await ana.apresenta(new Trilha("video", "tela"));
    await ate("Bia vê", () => bia.ve(ana, "tela"), 3_000);
    await passa(2_000);
    bia.esquece(ana, "tela");
    await passa(5_000);
    expect(bia.mostra(ana, "tela")).toBe(false);
    bia.malha.rearmarVideo(ana.chave, "tela");
    expect(await ate("volta", () => bia.ve(ana, "tela"), 3_000)).toBeLessThan(2_500);
  });

  it("uma página que não muda não manda nada, e continua na tela", async () => {
    const { ana, bia } = await ligadas();
    const tela = new Trilha("video", "tela");
    await ana.apresenta(tela);
    await ate("Bia vê", () => bia.ve(ana, "tela"), 3_000);
    tela.parada = true;
    await passa(20_000);
    expect(bia.mostra(ana, "tela")).toBe(true);
  });

  it("a tela vai só a quem pediu, e o som dela na linha dele, junto da imagem", async () => {
    const { sala, ana, bia } = await ligadas();
    const caio = sala.pessoa("caio");
    void caio.entra();
    await ate("Caio chega", () => caio.ouve(ana), 1_000);
    const [imagem, som] = [new Trilha("video", "tela"), new Trilha("audio", "som da tela")];
    for (const t of [imagem, som]) expect(ana.malha.enviarTrilha(bia.chave, t as unknown as MediaStreamTrack)?.vivo).toBe(true);
    await ate("Bia vê e ouve a tela", () => bia.recebe(ana, 2) === imagem && bia.recebe(ana, 3) === som, 2_000);
    expect(bia.recebe(ana, 0)?.label).toBe("microfone de ana");
    await passa(2_000);
    expect([caio.recebe(ana, 2), caio.recebe(ana, 3)]).toEqual([null, null]);
    expect(ana.malha.enviarTrilha("ff".repeat(32), imagem as unknown as MediaStreamTrack)).toBeNull();
  });

  it("um envio que se encerra tarde não apaga a tela que tomou o lugar dele; e quem sai leva o seu", async () => {
    const { ana, bia } = await ligadas();
    const [velha, nova] = [cam("velha"), cam("nova")] as unknown as [MediaStreamTrack, MediaStreamTrack];
    const primeiro = ana.malha.enviarTrilha(bia.chave, velha);
    const segundo = ana.malha.enviarTrilha(bia.chave, nova);
    await primeiro?.encerrar();
    await primeiro?.definirBitrateKbps(1);
    expect(saindo(ana, 2)).toBe(nova);
    expect(pcDe(ana).getTransceivers()[2]?.teto).toEqual({});
    await segundo?.definirBitrateKbps(2_500);
    expect(pcDe(ana).getTransceivers()[2]?.teto).toEqual({ maxBitrate: 2_500_000 });
    await bia.sai();
    await passa(100);
    expect(segundo?.vivo).toBe(false);
    expect(await segundo?.estatisticas()).toBeNull();
  });

  it("a perda que se conta é a do intervalo, e uma conexão nova recomeça a conta", async () => {
    const { sala, ana, bia } = await ligadas();
    const envio = ana.malha.enviarTrilha(bia.chave, cam("tela") as unknown as MediaStreamTrack);
    await passa(2_000);
    expect(await envio?.estatisticas()).toEqual({ rttMs: 42, lossPct: 0 });
    let i = 0;
    sala.internet.perde = () => i++ % 2 === 0;
    await passa(2_000);
    expect((await envio?.estatisticas())?.lossPct).toBeCloseTo(50, 0);
    sala.internet.perde = () => false;
    await passa(2_000);
    expect((await envio?.estatisticas())?.lossPct).toBe(0);
    sala.some(bia);
    await passa(200);
    const volta = sala.pessoa("bia");
    void volta.entra();
    await ate("se ouvem", seOuvem(ana, volta), 3_000);
    i = 0;
    sala.internet.perde = () => i++ % 2 === 0;
    await envio?.estatisticas();
    await passa(1_000);
    expect((await envio?.estatisticas())?.lossPct).toBeCloseTo(50, 0);
  });

  it("e a da conexão nova não se mede contra o que se contou na velha", async () => {
    const { sala, ana, bia } = await ligadas();
    const envio = ana.malha.enviarTrilha(bia.chave, cam("tela") as unknown as MediaStreamTrack);
    await passa(20_000);
    await envio?.estatisticas();
    sala.some(bia);
    const volta = sala.pessoa("bia");
    let i = 0;
    sala.internet.perde = () => i++ % 2 === 0;
    void volta.entra();
    await ate("se ouvem", seOuvem(ana, volta), 3_000);
    await passa(1_000);
    expect((await envio?.estatisticas())?.lossPct).toBeCloseTo(50, -1);
  });
});

describe("numa conversa direta", () => {
  it("ligar a câmera negocia uma vez, e a imagem some da outra tela quando ela desliga", async () => {
    const { sala, ana, bia } = await ligadas("casa", { direta: true });
    for (const [eu, ela] of [[ana, bia], [bia, ana]] as const) {
      const antes = negociou(sala);
      await eu.camera(cam());
      await ate("vê", () => ela.ve(eu), 1_500);
      await eu.camera(cam("outra"));
      await passa(1_000);
      expect(negociou(sala) - antes).toBe(1);
      await eu.camera(null);
      await ate("some", () => !ela.mostra(eu), 1_500);
      expect(negociou(sala) - antes).toBe(2);
    }
  });

  it("as duas câmeras quase juntas, com os recados de cada uma no seu ritmo: as duas são vistas, e nada recomeça", async () => {
    for (let folga = -100; folga <= 100; folga += 25) {
      for (const [daAna, daBia] of [[5, 5], [5, 90], [90, 5]] as const) {
        const { sala, ana, bia } = await ligadas("internet", { direta: true });
        const ids = [pcDe(ana).id, pcDe(bia).id];
        sala.fio = (r) => [r.de === "ana" ? daAna : daBia];
        const [primeira, segunda] = folga < 0 ? [ana, bia] : [bia, ana];
        void primeira.camera(cam());
        await passa(Math.abs(folga));
        void segunda.camera(cam());
        const oQue = `folga ${folga}, ${daAna}/${daBia} ms`;
        await ate(oQue, () => ana.ve(bia) && bia.ve(ana), 1_500);
        await passa(1_500);
        expect([pcDe(ana).id, pcDe(bia).id, seOuvem(ana, bia)()], oQue).toEqual([...ids, true]);
      }
    }
  });

  it.each([60, 150, 400])("a proposta que ela desfez ao responder à minha não vale quando chega %i ms depois", async (atraso) => {
    const { sala, ana, bia } = await ligadas("internet", { direta: true });
    const ids = [pcDe(ana).id, pcDe(bia).id];
    // As duas propõem no mesmo instante, e tudo o que é de Bia passa à frente da oferta dela.
    sala.fio = (r) => [r.de === "bia" && r.tipo === "oferta" ? atraso : 10];
    const antes = sala.recados.length;
    await Promise.all([ana.camera(cam()), bia.camera(cam())]);
    await ate("as duas se veem", () => ana.ve(bia) && bia.ve(ana), 1_500 + 2 * atraso);
    await passa(3_000);
    // Uma rodada basta: a resposta de Bia já leva a câmera dela, e Ana não responde ao que foi desfeito.
    const foram = sala.recados.slice(antes).filter((r) => r.tipo !== "enderecos");
    expect(foram.map((r) => [r.de, r.tipo, r.corpo["li"]])).toEqual([
      ["ana", "oferta", 0],
      ["bia", "oferta", 1],
      ["bia", "resposta", undefined],
    ]);
    expect([pcDe(ana).id, pcDe(bia).id, seOuvem(ana, bia)()]).toEqual([...ids, true]);
  });

  it("a oferta que se perde muito depois de ligar vai de novo em um segundo", async () => {
    const { sala, ana, bia } = await ligadas("casa", { direta: true });
    await passa(30_000);
    let perdeu = false;
    sala.fio = (r) => {
      if (perdeu || r.tipo !== "oferta") return [10];
      perdeu = true;
      return [];
    };
    await ana.camera(cam());
    expect(await ate("Bia vê", () => bia.ve(ana), 5_000)).toBeLessThan(1_800);
  });

  it("o núcleo reinicia: a voz que vai direto nem sente", async () => {
    const { sala, ana, bia } = await ligadas("casa", { direta: true });
    const antes = [pcDe(ana).id, pcDe(bia).id];
    sala.morreNucleo(ana, 1_000);
    for (let i = 0; i < 80; i++) {
      await passa(100);
      expect(seOuvem(ana, bia)()).toBe(true);
    }
    expect([pcDe(ana).id, pcDe(bia).id]).toEqual(antes);
  });

  it.each(["ana", "bia"])("e a que passava pelo de %s volta um segundo depois dele", async (quem) => {
    const { sala, ana, bia } = await ligadas("nada", { direta: true });
    await ana.camera(cam());
    await ate("vê", () => bia.ve(ana), 1_500);
    const antes = pcDe(ana).id;
    sala.morreNucleo(quem === "ana" ? ana : bia, 1_000);
    await passa(1_000);
    expect(await ate("voltam", () => seOuvem(ana, bia)() && bia.ve(ana), 5_000)).toBeLessThan(1_800);
    // Por uma conexão nova: a de antes ainda insistiria por segundos no caminho que acabou.
    expect(pcDe(ana).id).not.toBe(antes);
  });
});
