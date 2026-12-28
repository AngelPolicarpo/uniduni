// `viva`: os recados que não ficam guardados. Aqui as ligações são de memória: dá para dizer quem está ligado a quem, atrasar
// uma delas, e matar outra sem que ninguém seja avisado.
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { setTimeout as dorme } from 'node:timers/promises';
import type Protomux from 'protomux';
import { hex, parDe } from '../../ensaios/apoio/no.ts';
import { resumoDe } from '../../src/l1/ordem/index.ts';
import { CLASSES, PROTOCOLO_VIVO, Viva, type Fim, type NomeDeClasse } from '../../src/l2/viva/index.ts';
import { Fio, ate } from '../helpers/fios.ts';

const CHAVE = resumoDe('teste', 'comunidade');
type Recado = { readonly k: NomeDeClasse; readonly autor: string; readonly corpo: any; readonly fim?: Fim };

class Gente {
  readonly #todas = new Map<string, Alguem>();
  readonly #fios: Fio[] = [];
  readonly fora = new Set<string>();
  de(nome: string, o: { vezes?: number; agora?: () => number } = {}): Alguem {
    const x = new Alguem(nome, this, o);
    this.#todas.set(x.id, x);
    return x;
  }
  liga(a: Alguem, b: Alguem, atraso = 0): Fio {
    const f = new Fio(atraso);
    this.#fios.push(f);
    a.conecta(f.a, b.id);
    b.conecta(f.b, a.id);
    return f;
  }
  nome(id: string): string { return this.#todas.get(id)?.nome ?? '?'; }
  fecha(): void { for (const x of this.#todas.values()) x.viva.fecha(); for (const f of this.#fios) f.fecha(); }
}
class Alguem {
  readonly id: string;
  readonly viva: Viva;
  readonly ouviu: Recado[] = [];
  readonly paraMim: Recado[] = [];
  readonly perdidas: string[] = [];
  readonly nome: string;
  constructor(nome: string, gente: Gente, o: { vezes?: number; agora?: () => number }) {
    this.nome = nome;
    const par = parDe(nome);
    this.id = hex(par.publicKey);
    this.viva = new Viva({ chave: CHAVE, par, agora: o.agora ?? Date.now, aceita: (id) => !gente.fora.has(id), ...(o.vezes === undefined ? {} : { vezes: o.vezes }) });
    this.viva.on('recado', (k: NomeDeClasse, autor: string, corpo: unknown, fim?: Fim) => { if (autor !== this.id) this.ouviu.push({ k, autor, corpo, ...(fim === undefined ? {} : { fim }) }); });
    this.viva.on('dirigido', (k: NomeDeClasse, autor: string, corpo: unknown) => { this.paraMim.push({ k, autor, corpo }); });
    this.viva.on('perdida', (id: string) => { this.perdidas.push(gente.nome(id)); });
  }
  conecta(mux: Protomux, id: string): void {
    this.viva.conexao(mux, id);
    (mux as unknown as { stream: { once(ev: string, f: () => void): void } }).stream.once('close', () => { this.viva.desconexao(mux); });
  }
  sabe(quem: Alguem, k: NomeDeClasse = 'sala'): any { return this.viva.um(k as never, quem.id); }
}

let gente = new Gente();
afterEach(() => { gente.fecha(); gente = new Gente(); });

/** Ana ligada a Bia, Bia ligada a Caio: Ana e Caio só se falam por Bia. */
async function emFila(o: { vezes?: number } = {}): Promise<[Alguem, Alguem, Alguem]> {
  const [ana, bia, caio] = [gente.de('Ana', o), gente.de('Bia', o), gente.de('Caio', o)];
  gente.liga(ana, bia);
  gente.liga(bia, caio);
  await ate('cada ponta saber de quem alcança a outra', () => ana.viva.alcanca(caio.id) && caio.viva.alcanca(ana.id));
  return [ana, bia, caio];
}
/** Os três ligados entre si; o fio que se devolve é o da Ana com a Bia. */
async function emRoda(o: { vezes?: number } = {}): Promise<[Alguem, Alguem, Alguem, Fio]> {
  const [ana, bia, caio] = [gente.de('Ana', o), gente.de('Bia', o), gente.de('Caio', o)];
  const f = gente.liga(ana, bia);
  gente.liga(bia, caio);
  gente.liga(ana, caio);
  await ate('todos saberem de todos', () => [[ana, bia], [bia, ana]].every(([x, y]) => x!.viva.entre(y!.id).length === 1));
  return [ana, bia, caio, f];
}

describe('o que se diz a todos', () => {
  it('chega a quem está ligado, vale até mudar, e acaba quando a pessoa diz', async () => {
    const [ana, bia] = [gente.de('Ana'), gente.de('Bia')];
    ana.viva.diz('sala', { c: 1 });
    gente.liga(ana, bia);
    await ate('chegar o que já valia', () => bia.sabe(ana)?.c === 1);
    ana.viva.diz('sala', { c: 2 });
    await ate('mudar', () => bia.sabe(ana)?.c === 2);
    ana.viva.cala('sala');
    await ate('acabar', () => bia.sabe(ana) === null);
    assert.deepEqual(bia.ouviu.map((r) => [r.corpo?.c ?? null, r.fim]), [[1, undefined], [2, undefined], [null, 'calou']]);
  });
  it('chega também a quem só se alcança por outra pessoa, e a quem se liga depois', async () => {
    const [ana, bia, caio] = await emFila();
    ana.viva.diz('sala', { c: 1 });
    await ate('chegar ao Caio', () => caio.sabe(ana)?.c === 1);
    const duda = gente.de('Duda');
    gente.liga(duda, caio);
    await ate('a quem chega contam o que já se sabia', () => duda.sabe(ana)?.c === 1);
    ana.viva.cala('sala');
    await ate('acabar para todos', () => [bia, caio, duda].every((x) => x.sabe(ana) === null));
  });
  it('num grupo em que todos se ligam, ninguém ouve a mesma coisa duas vezes', async () => {
    const [ana, bia, caio] = await emRoda();
    for (let i = 1; i <= 5; i++) { ana.viva.diz('sala', { c: i }); await dorme(110); }
    await ate('chegar o último', () => bia.sabe(ana)?.c === 5 && caio.sabe(ana)?.c === 5);
    for (const x of [bia, caio]) assert.deepEqual(x.ouviu.filter((r) => r.autor === ana.id).map((r) => r.corpo.c), [1, 2, 3, 4, 5]);
  });
  it('o que muda depressa demais espera, e o que vai é o último', async () => {
    const [ana, bia] = [gente.de('Ana'), gente.de('Bia')];
    gente.liga(ana, bia);
    await ate('se ligarem', () => ana.viva.ligados.length === 1);
    for (let i = 1; i <= 50; i++) ana.viva.diz('sala', { c: i });
    await ate('chegar o último', () => bia.sabe(ana)?.c === 50);
    assert.deepEqual(bia.ouviu.map((r) => r.corpo.c), [1, 50]);
  });
  it('sem notícia, deixa de valer; e quem continua lá renova sozinho', async () => {
    const vezes = 100;
    const [ana, bia] = [gente.de('Ana', { vezes }), gente.de('Bia', { vezes })];
    const f = gente.liga(ana, bia);
    ana.viva.diz('sala', { c: 1 });
    await dorme((2.5 * CLASSES.sala.validade) / vezes);
    assert.equal(bia.sabe(ana)?.c, 1);
    f.cala();
    await ate('vencer', () => bia.sabe(ana) === null, (2 * CLASSES.sala.validade) / vezes);
    assert.equal(bia.ouviu.at(-1)!.fim, 'venceu');
  });
  it('se a ligação cai e ninguém mais traz notícia dela, não se espera a validade toda', async () => {
    const vezes = 50;
    const [ana, bia] = [gente.de('Ana', { vezes }), gente.de('Bia', { vezes })];
    const f = gente.liga(ana, bia);
    ana.viva.diz('sala', { c: 1 });
    await ate('chegar', () => bia.sabe(ana)?.c === 1);
    f.fecha();
    assert.ok((await ate('vencer', () => bia.sabe(ana) === null)) < (0.7 * CLASSES.sala.validade) / vezes);
  });
  it('de quem deixou de ser membro não vale mais nada, nem do que já se sabia', async () => {
    const [ana, bia] = [gente.de('Ana'), gente.de('Bia')];
    gente.liga(ana, bia);
    ana.viva.diz('sala', { c: 1 });
    await ate('chegar', () => bia.sabe(ana)?.c === 1);
    gente.fora.add(ana.id);
    bia.viva.reve();
    assert.equal(bia.sabe(ana), null);
    assert.equal(bia.ouviu.at(-1)!.fim, 'fora');
    assert.deepEqual(bia.viva.ligados, []);
  });
  it('um repetido que chega depois do fim não traz a pessoa de volta', async () => {
    const [ana, bia, caio] = [gente.de('Ana'), gente.de('Bia'), gente.de('Caio')];
    // Caio ainda não soube que as duas se ligaram, e repassa à Bia o que ela já ouviu, devagar.
    gente.liga(caio, bia, 200);
    gente.liga(ana, caio);
    await dorme(900);
    gente.liga(ana, bia);
    await ate('se ligarem', () => ana.viva.ligados.includes(bia.id));
    ana.viva.diz('sala', { c: 1 });
    await ate('chegar', () => bia.sabe(ana)?.c === 1);
    ana.viva.cala('sala');
    await ate('acabar', () => bia.sabe(ana) === null);
    await dorme(400);
    assert.deepEqual(bia.ouviu.filter((r) => r.autor === ana.id).map((r) => r.corpo?.c ?? r.fim), [1, 'calou']);
  });
});

describe('quem mente', () => {
  type Cru = { readonly manda: (b: Buffer) => void; readonly dizLigadoA: (id: string) => void; readonly veio: Buffer[]; readonly aberta: () => boolean };
  /** Uma ligação em que se escrevem os bytes que se quiser. */
  async function aCru(quem: Alguem, comoSe: string): Promise<Cru> {
    const f = new Fio();
    quem.conecta(f.b, comoSe);
    const veio: Buffer[] = [];
    const raw = { preencode(s: any, b: Buffer) { s.end += b.length; }, encode(s: any, b: Buffer) { s.buffer.set(b, s.start); s.start += b.length; }, decode(s: any) { const b = s.buffer.subarray(s.start, s.end); s.start = s.end; return b; } };
    const canal = f.a.createChannel({ protocol: PROTOCOLO_VIVO, id: resumoDe('canal-vivo/1', CHAVE) } as never)!;
    const recados = canal.addMessage({ encoding: raw, onmessage: (b: Buffer) => { veio.push(Buffer.from(b)); } } as never) as unknown as { send(b: Buffer): void };
    const ligacoes = canal.addMessage({ encoding: raw } as never) as unknown as { send(b: Buffer): void };
    canal.open();
    await (canal as unknown as { fullyOpened(): Promise<boolean> }).fullyOpened();
    return {
      manda: (b) => { const n = Buffer.alloc(4); n.writeUInt32BE(b.length); recados.send(Buffer.concat([n, b])); },
      dizLigadoA: (id) => { ligacoes.send(Buffer.concat([Buffer.from([1, 0, 1]), Buffer.from(id.slice(0, 16), 'hex')])); },
      veio, aberta: () => !(canal as unknown as { closed: boolean }).closed,
    };
  }
  /** Um recado bem assinado por essa pessoa, para outra. */
  function assina(nome: string, k: NomeDeClasse, corpo: object, para: string): Buffer {
    const par = parDe(nome);
    const b = Buffer.concat([Buffer.alloc(105), Buffer.from(para, 'hex'), Buffer.from(JSON.stringify(corpo))]);
    b[0] = CLASSES[k].n;
    b.writeBigUInt64BE(BigInt(Date.now()), 1);
    par.publicKey.copy(b, 9);
    par.assina(resumoDe('viva/1', CHAVE, b.subarray(0, 41), b.subarray(105))).copy(b, 41);
    return b;
  }
  it('quem leva uma pergunta não pode respondê-la no lugar da pessoa', async () => {
    const [ana, caio, mal] = ['Ana', 'Caio', 'Mal'].map((n) => gente.de(n)) as [Alguem, Alguem, Alguem];
    const { manda, dizLigadoA, veio } = await aCru(ana, mal.id);
    dizLigadoA(caio.id);
    await ate('Ana achar que por ali chega ao Caio', () => ana.viva.alcanca(caio.id));
    const resposta = ana.viva.pede(caio.id, { oi: 1 }, 300);
    await ate('a pergunta passar', () => veio.length > 0);
    const { i } = JSON.parse(veio[0]!.subarray(4 + 137).toString()) as { i: string };
    manda(assina('Mal', 'pedido', { r: i, v: { falso: true } }, ana.id));
    assert.equal(await resposta, null);
  });
  it('não muda um recado alheio, não fala por outro, e quem insiste perde a ligação', async () => {
    const [ana, bia] = [gente.de('Ana'), gente.de('Bia')];
    const mal = gente.de('Mal');
    const { manda, veio, aberta } = await aCru(ana, mal.id);
    ana.viva.diz('sala', { c: 1 });
    await ate('ouvir a Ana', () => veio.length > 0);
    const daAna = veio[0]!.subarray(4);
    // Um recado da Ana, com outro corpo; e outro com a Bia por autora.
    const mudado = Buffer.from(daAna); mudado[mudado.length - 2] = 0x39; mudado.writeBigUInt64BE(BigInt(Date.now() + 5), 1);
    const forjado = Buffer.from(mudado); Buffer.from(bia.id, 'hex').copy(forjado, 9);
    manda(forjado);
    await dorme(60);
    assert.equal(ana.sabe(bia), null);
    assert.equal(ana.sabe(ana)?.c, 1);
    assert.equal(aberta(), true, 'um engano não derruba ninguém');
    for (let i = 0; i < 25; i++) { const x = Buffer.from(forjado); x.writeBigUInt64BE(BigInt(Date.now() + 10 + i), 1); manda(x); }
    await ate('perder a ligação', () => !aberta());
  });
  it('um recado guardado para repetir muito depois não vale', async () => {
    const [ana, bia, caio] = [gente.de('Ana', { agora: () => Date.now() - 11 * 60_000 }), gente.de('Bia'), gente.de('Caio')];
    // De quem está na outra ponta, a conexão prova que é de agora, mesmo com o relógio errado.
    gente.liga(ana, bia);
    ana.viva.diz('sala', { c: 1 });
    await ate('chegar direto', () => bia.sabe(ana)?.c === 1);
    gente.liga(bia, caio);
    await dorme(150);
    assert.equal(caio.sabe(ana), null, 'repassado, ele parece um antigo');
  });
  it('quem fala sem parar gasta só a própria cota', async () => {
    const [ana, bia, caio] = await emRoda();
    for (let i = 0; i < 300; i++) ana.viva.manda(bia.id, 'falando', { i });
    caio.viva.manda(bia.id, 'falando', { i: 'caio' });
    await ate('ouvir o Caio', () => bia.paraMim.some((r) => r.autor === caio.id));
    const dela = bia.paraMim.filter((r) => r.autor === ana.id).length;
    assert.ok(dela >= CLASSES.falando.rajada && dela < CLASSES.falando.rajada + 30, `${dela}`);
  });
});

describe('o que se diz a uma pessoa só', () => {
  it('vai direto, e a mais ninguém; sem ligação, por quem alcança as duas', async () => {
    const [ana, bia, caio] = await emFila();
    assert.equal(ana.viva.manda(bia.id, 'sinal', { oi: 1 }), true);
    assert.equal(ana.viva.manda(caio.id, 'sinal', { oi: 2 }), true);
    await ate('chegarem', () => bia.paraMim.length === 1 && caio.paraMim.length === 1);
    await dorme(50);
    assert.deepEqual([bia, caio].map((x) => x.paraMim.map((r) => [r.autor === ana.id, r.corpo.oi])), [[[true, 1]], [[true, 2]]]);
    assert.equal(ana.viva.manda(gente.de('Duda').id, 'sinal', {}), false, 'não há caminho');
  });
  it('por mais de um caminho, chega uma vez', async () => {
    const [ana, caio, ...meio] = ['Ana', 'Caio', 'Bia', 'Duda', 'Eva'].map((n) => gente.de(n)) as [Alguem, Alguem, ...Alguem[]];
    for (const m of meio) { gente.liga(ana, m); gente.liga(m, caio); }
    await ate('haver três caminhos', () => ana.viva.entre(caio.id).length === 3);
    for (let i = 0; i < 20; i++) ana.viva.manda(caio.id, 'sinal', { i });
    await ate('chegarem', () => caio.paraMim.length >= 20);
    await dorme(80);
    assert.deepEqual(caio.paraMim.map((r) => r.corpo.i).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i));
  });
  it('a sala em que acabo de entrar chega antes do que mando a quem está nela', async () => {
    const [ana, bia] = [gente.de('Ana'), gente.de('Bia')];
    gente.liga(ana, bia);
    ana.viva.diz('sala', { c: 'outra' });
    await ate('chegar', () => bia.sabe(ana)?.c === 'outra');
    const ordem: string[] = [];
    bia.viva.on('recado', (_k, _a, corpo) => { ordem.push(corpo.c); });
    bia.viva.on('dirigido', () => { ordem.push('sinal'); });
    ana.viva.diz('sala', { c: 'esta' });
    ana.viva.manda(bia.id, 'sinal', {});
    await ate('chegarem', () => ordem.length === 2);
    assert.deepEqual(ordem, ['esta', 'sinal']);
  });
  it('perguntar tem resposta, ou um prazo', async () => {
    const [ana, bia, caio] = await emFila();
    caio.viva.atende(() => null);
    caio.viva.atende(async (autor, q) => ({ ola: gente.nome(autor), soma: q.a + q.b }));
    assert.deepEqual(await ana.viva.pede(caio.id, { a: 2, b: 3 }), { ola: 'Ana', soma: 5 });
    const desde = performance.now();
    assert.equal(await ana.viva.pede(bia.id, { a: 1 }, 80), null, 'ninguém atende');
    assert.ok(performance.now() - desde >= 75);
    assert.equal(await ana.viva.pede(gente.de('Duda').id, {}, 5_000), null, 'nem há a quem perguntar');
    assert.ok(performance.now() - desde < 1_000);
  });
});

describe('a ligação que morre calada', () => {
  it('sem suspeita, o que se manda por ela se perde', async () => {
    const [ana, bia, , f] = await emRoda();
    f.cala();
    ana.viva.manda(bia.id, 'sinal', { i: 1 });
    await dorme(150);
    assert.deepEqual(bia.paraMim, []);
  });
  it('quem desconfia manda também por outra pessoa; e do outro lado se percebe, e se responde pelo mesmo caminho', async () => {
    const [ana, bia, caio, f] = await emRoda({ vezes: 10 });
    await dorme(250);
    f.cala();
    ana.viva.duvida(bia.id);
    ana.viva.manda(bia.id, 'sinal', { i: 1 });
    await ate('chegar por Caio', () => bia.paraMim.length === 1);
    assert.deepEqual(bia.perdidas, ['Ana'], 'a ligação que ela vê já não existe');
    bia.viva.manda(ana.id, 'sinal', { i: 2 });
    await ate('a resposta voltar', () => ana.paraMim.length === 1);
    assert.deepEqual(caio.paraMim, [], 'quem leva não abre');
  });
  it('se ela estava viva, desconfiar não repete nada, e uma hora se deixa de desconfiar', async () => {
    const vezes = 50;
    // A ligação direta é a mais lenta: o que vai por Caio chega antes.
    const [ana, bia, caio] = [gente.de('Ana', { vezes }), gente.de('Bia', { vezes }), gente.de('Caio', { vezes })];
    gente.liga(ana, bia, 60);
    gente.liga(bia, caio);
    gente.liga(ana, caio);
    await ate('todos saberem de todos', () => ana.viva.ligados.length === 2 && ana.viva.entre(bia.id).length === 1);
    await dorme(150);
    ana.viva.duvida(bia.id);
    for (let i = 0; i < 5; i++) ana.viva.manda(bia.id, 'sinal', { i });
    assert.ok((await ate('chegarem', () => bia.paraMim.length === 5)) < 55, 'por Caio');
    await dorme(150);
    assert.deepEqual(bia.paraMim.map((r) => r.corpo.i).sort(), [0, 1, 2, 3, 4]);
    await dorme(10_000 / vezes);
    bia.perdidas.length = 0;
    ana.viva.manda(bia.id, 'sinal', { i: 5 });
    await ate('chegar', () => bia.paraMim.length === 6);
    assert.deepEqual(bia.perdidas, [], 'agora só vai direto');
  });
  it('e se quem morreu foi o outro caminho, chega do mesmo jeito', async () => {
    const [ana, bia, caio] = [gente.de('Ana'), gente.de('Bia'), gente.de('Caio')];
    gente.liga(ana, bia);
    const f = gente.liga(bia, caio);
    gente.liga(ana, caio);
    await ate('Ana saber que Caio alcança a Bia', () => ana.viva.entre(bia.id).length === 1);
    f.cala();
    ana.viva.duvida(bia.id);
    ana.viva.manda(bia.id, 'sinal', { i: 1 });
    await ate('chegar', () => bia.paraMim.length === 1);
  });
  it('quando ela fecha, o que a pessoa disse nesse meio-tempo é contado por quem está ligado às duas', async () => {
    const [ana, bia, , f] = await emRoda();
    f.cala();
    ana.viva.diz('sala', { c: 1 });
    await dorme(100);
    assert.equal(bia.sabe(ana), null);
    f.fecha();
    await ate('chegar', () => bia.sabe(ana)?.c === 1);
  });
});
