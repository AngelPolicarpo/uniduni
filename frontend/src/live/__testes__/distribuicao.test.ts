import { describe, expect, it, vi } from "vitest";
import { Banda, Credito, preferenciasDeVideo, perfilDeVideo, repartir } from "../distribuicao/banda";
import { abrirDistribuicao, fragmentar, Montagem, novaDistribuicao } from "../distribuicao/quadros";
import { ramos, destinatarios, tetoComum } from "../distribuicao/plano";
import { conviteValido, Recepcao } from "../distribuicao/recepcao";
import { Canal } from "../distribuicao/canal";

describe("a conexão da casa", () => {
  it("mede o transporte uma vez e separa o que já foi gasto em áudio e tela", () => {
    const rtc = { readyState: "open", bufferedAmount: 0, send: vi.fn() };
    const c = new Canal(rtc as unknown as RTCDataChannel, vi.fn());
    const stats = (n: number) => [
      { type: "transport", bytesSent: n * 125_000 },
      { type: "outbound-rtp", kind: "audio", mid: "0", bytesSent: n * 6_000 },
      { type: "outbound-rtp", kind: "audio", mid: "3", bytesSent: n * 8_000 },
      { type: "outbound-rtp", kind: "video", mid: "2", bytesSent: n * 80_000 },
      { type: "candidate-pair", nominated: true, currentRoundTripTime: 0.07 },
    ] as unknown as RTCStatsReport;
    expect(c.medir(stats(1), 0)).toBeNull();
    expect(c.medir(stats(3), 2000)).toMatchObject({ kbps: 1000, voz: 112, tela: 640, rtt: 70 });
    expect(c.medir(stats(0), 3000)).toBeNull();
    rtc.bufferedAmount = 300_000;
    expect(c.enviar(new ArrayBuffer(100))).toBe(false);
    expect(rtc.send).not.toHaveBeenCalled();
  });

  it("não confunde limite agregado com limite por espectador", () => {
    const tetos = new Map([["pequena", 120], ["boa", 2500], ["outra", 2500]]);
    expect([...repartir(tetos, 3120).values()]).toEqual([120, 1500, 1500]);
    expect([...repartir(tetos, 1).values()].reduce((a, b) => a + b)).toBe(1);
    expect(perfilDeVideo(100, 1080)).toMatchObject({ maxBitrate: 100000, maxFramerate: 4, scaleResolutionDownBy: 4 });
  });

  it("só preenche a preferência ausente e não aceita valores desconhecidos", () => {
    expect(preferenciasDeVideo().colaborar).toBe("assistindo");
    expect(preferenciasDeVideo({ envio: 2 })).toMatchObject({ colaborar: "assistindo", envio: 2 });
    expect(preferenciasDeVideo({ colaborar: "nunca" }).colaborar).toBe("nunca");
    expect(preferenciasDeVideo({ colaborar: "chamada" }).colaborar).toBe("chamada");
    const p = preferenciasDeVideo({ colaborar: "sempre" as never, envio: Infinity, repasse: -5 });
    expect(p).toMatchObject({ colaborar: "nunca", envio: null, repasse: null });
  });

  it("não soma largura de banda por conexão", () => {
    const p = preferenciasDeVideo();
    const b = new Banda();
    const bom = { kbps: 500, voz: 60, perda: 0, rtt: 50, fila: 0 };
    const ruim = { ...bom, perda: 0.06 };
    b.medir(new Map([["a", ruim], ["b", bom], ["c", bom]]), p);
    expect(b.kbps).toBe(1500);
    expect(b.teto(p)).toBe(6000);
    b.medir(new Map([["a", ruim], ["b", { ...bom, rtt: 230 }], ["c", bom]]), p);
    expect(b.teto(p)).toBeLessThan(6000);
    const menor = b.teto(p);
    for (let i = 0; i < 5; i++) b.medir(new Map([["a", bom]]), p);
    expect(b.teto(p)).toBeGreaterThan(menor);
    expect(b.dividir(p, 3, true, true, 3, false).repasse).toBe(0);
  });

  it("libera o vídeo ao voltar ao automático depois de limitar a conexão", () => {
    const b = new Banda();
    const restrito = preferenciasDeVideo({ envio: 1 });
    const automatico = preferenciasDeVideo();
    b.medir(new Map([["a", { rtt: 40, perda: 0.05, kbps: 800, fila: 0, voz: 760 }]]), restrito);
    expect(b.dividir(restrito, 9, false, true, 9, false).tela).toBe(0);
    expect(b.dividir(automatico, 9, false, true, 9, false).tela).toBeGreaterThan(4000);
  });

  it("reserva áudio e impede que duas funções usem toda a cota", () => {
    const p = preferenciasDeVideo({ colaborar: "chamada", envio: 5, repasse: 1 });
    const b = new Banda();
    expect(b.dividir(p, 4, false, false, 0, false).repasse).toBe(1000);
    for (const [tela, musica] of [[true, false], [false, true]]) {
      const a = b.dividir(p, 4, true, tela, 4, musica);
      expect(a.repasse).toBe(0);
      expect(a.cameras + a.tela).toBeLessThan(4400);
    }
    const c = new Credito();
    expect(c.cabe(60_000, 1000, 0)).toBe(true);
    expect(c.cabe(10_000, 1000, 1)).toBe(false);
    expect(c.cabe(10_000, 1000, 100)).toBe(true);
    expect(c.cabe(1, 0, 500)).toBe(false);
  });
});

describe("rotas", () => {
  it.each([5, 10, 20, 50, 100])("%i pessoas, sem ciclos e sem ultrapassar o teto", n => {
    const lista = Array.from({ length: n - 1 }, (_, i) => ({ id: String(i), vendo: true, kbps: 5000 }));
    const tetos = new Map(lista.map(o => [o.id, 2500]));
    expect(ramos(tetos, [])).toEqual([]);
    const plano = ramos(tetos, lista);
    const atendidos = plano.flatMap(destinatarios);
    expect(new Set(atendidos).size).toBe(atendidos.length);
    expect(plano.every(g => g.filhos.length <= 2 && g.assiste)).toBe(true);
    expect(tetoComum(plano, tetos, lista)).toBe(2500);
    const saidas = lista.length - atendidos.length + plano.length;
    expect(saidas).toBe(Math.ceil((n - 1) / 3));
    expect([...repartir(tetos, 7000).values()].reduce((s, k) => s + k)).toBeLessThanOrEqual(7000);
  });

  it("não muda os destinos nem as chaves com pequenas oscilações na mesma faixa", () => {
    const lista = ["a", "b", "c", "d", "e", "f"].map(id => ({ id, vendo: true, kbps: 2500 }));
    const tetos = new Map(lista.map(o => [o.id, 1200]));
    const antes = ramos(tetos, lista);
    const variou = lista.reverse().map((o, i) => ({ ...o, kbps: 2600 - i * 25 }));
    expect(ramos(tetos, variou)).toEqual(antes);
  });

  it("um repassador fora da audiência não ganha a imagem e só vale para dois destinos", () => {
    const lista = ["a", "b", "c"].map(id => ({ id, vendo: true, kbps: 0 }));
    const tetos = new Map(lista.map(o => [o.id, 1200]));
    const oferta = { id: "d", vendo: false, kbps: 2400 };
    const [r] = ramos(tetos, [...lista, oferta]);
    expect(r.assiste).toBe(false);
    expect(destinatarios(r)).toHaveLength(2);
    expect(destinatarios(r)).not.toContain("d");
    expect(ramos(tetos, [...lista, { ...oferta, kbps: 900 }])).toEqual([]);
  });

  it("recusa destinos duplicados, o próprio voluntário ou o apresentador", () => {
    const [a, b, c] = ["a", "b", "c"].map(v => v.repeat(64));
    const x = { s: "tela", via: null, rota: "a".repeat(16), publica: a };
    for (const filhos of [[c, c], [b], [a], [], [123], [c, b, a]]) {
      expect(conviteValido({ ...x, filhos }, b, a)).toBe(false);
    }
    expect(conviteValido({ ...x, filhos: [c] }, b, a)).toBe(true);
  });
});

describe("a transmissão protegida", () => {
  it("um voluntário repassa apenas a quem confirmou na própria ligação e para ao retirar a cota", async () => {
    const e = await novaDistribuicao();
    const enviarDados = vi.fn(() => true), exibir = vi.fn(), falhou = vi.fn();
    const oferta = vi.fn(() => 1000);
    const r = new Recepcao({ podeDistribuir: () => true, enviarDados }, "origem", {
      s: "tela", rota: e.rota, publica: e.publica, via: null, filhos: ["bia", "duda"],
    }, oferta, new Credito(), { exibir, falhou, repassando: vi.fn() });
    const produzir = async () => {
      for (const p of fragmentar(await e.selar(new ArrayBuffer(128), true))) r.recebe("origem", p);
    };
    try {
      r.confirmar("fora");
      r.confirmar("bia");
      await produzir();
      await vi.waitFor(() => expect(enviarDados).toHaveBeenCalledTimes(1));
      expect(enviarDados).toHaveBeenCalledWith("bia", expect.any(ArrayBuffer));
      oferta.mockReturnValue(0);
      r.confirmar("duda");
      await produzir();
      await vi.waitFor(() => expect(oferta).toHaveBeenCalledTimes(2));
      expect(enviarDados).toHaveBeenCalledTimes(1);
      expect(exibir).not.toHaveBeenCalled();
      expect(falhou).not.toHaveBeenCalled();
    } finally { r.fechar(); }
  });

  it("entrega somente a quem recebeu o acesso, inclusive com quadros fragmentados", async () => {
    const e = await novaDistribuicao();
    const ver = await abrirDistribuicao(e.rota, e.publica, e.leitura);
    const passar = await abrirDistribuicao(e.rota, e.publica);
    const dados = new Uint8Array(91_000).fill(53).buffer;
    const b = await e.selar(dados, true);
    const juntador = new Montagem();
    const fs = fragmentar(b);
    expect(fs.length).toBeGreaterThan(1);
    expect(juntador.recebe(fs[1])).toBeNull();
    const inteiro = fs.map(f => juntador.recebe(f)).at(-1)!;
    expect((await passar(inteiro))?.dados).toBeNull();
    expect((await ver(inteiro))?.dados).toEqual(dados);
    expect(await ver(inteiro)).toBeNull();
    const proximo = await e.selar(dados, false);
    new Uint8Array(proximo)[30] ^= 1;
    expect(await ver(proximo)).toBeNull();
    expect((await ver(await e.selar(dados, true)))?.lacuna).toBe(true);
    const nova = await novaDistribuicao();
    expect(await ver(await nova.selar(dados, true))).toBeNull();
  });
});
