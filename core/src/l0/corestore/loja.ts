// Muitos registros num banco só.
//
// Sozinho, o Hypercore abre um banco para cada registro, e cada banco aberto reserva disco para o diário dele: com
// algumas dezenas de conversas eram gigabytes. Juntos, reservam o de um. O que se apaga também só volta ao disco quando
// o banco é arrumado, e quem o arruma é daqui.
import fs from 'node:fs/promises';
import Hypercore, { type BancoDeRegistros, type HypercoreKeyPair, type Nucleo } from 'hypercore';
import crypto from 'hypercore-crypto';
import { CoreHandleImpl, type WritableCoreHandle } from './index.ts';

const MIB = 1024 * 1024;
/**
 * Quanto se junta na memória antes de virar arquivo. O diário reserva isto no disco enquanto o banco está aberto.
 * Mensagem é pequena, e pouco basta; para os anexos, pouco demais encheria a pasta de pedacinhos.
 */
const JUNTA = { mensagens: 4 * MIB, anexos: 16 * MIB } as const;
export type Guarda = keyof typeof JUNTA;

/** Quem apaga costuma apagar mais de uma coisa: o banco se arruma depois da última. */
const ARRUMA_MS = 15_000;
/** Soltar o que divide arquivo com o que ainda vale é copiar o que vale. Só quando a sobra é grande, e uma parte boa do todo. */
const SOBRA = { bytes: 64 * MIB, parte: 1 / 3 } as const;
/** O que precisa caber no disco além da própria arrumação. */
const FOLGA = 32 * MIB;
/** Onde fica anotado de quem é cada registro. */
const DONO = 'dono';

/**
 * O banco de uma pasta. Nada nosso pode morar nela: ao abrir, todo arquivo que ele não conhece vai para dentro de `db/`.
 * `allowBackup`: ela pode ter vindo de outro disco, e sem isto não abriria (quem trata do que isso muda é
 * `composition/lugar.ts`).
 */
export const bancoDe = (dir: string, guarda: Guarda): BancoDeRegistros => Hypercore.defaultStorage(dir, { allowBackup: true, writeBufferSize: JUNTA[guarda] });

type Aberto = { readonly core: Nucleo; readonly sessoes: Hypercore[] };

export class Loja {
  readonly #dir: string;
  readonly #guarda: Guarda;
  #banco: Promise<BancoDeRegistros> | null = null;
  readonly #abertos = new Map<string, Aberto>();
  readonly #fechando = new Map<string, Promise<void>>();
  #vaiArrumar: NodeJS.Timeout | null = null;
  #arrumando: Promise<void> | null = null;
  #fechada = false;

  constructor(dir: string, guarda: Guarda) { this.#dir = dir; this.#guarda = guarda; }

  /** Um banco que não abriu não serve mais: quem pedir depois tenta de novo, do começo. */
  #pronto(): Promise<BancoDeRegistros> {
    if (this.#fechada) return Promise.reject(Object.assign(new Error('o app está fechando'), { code: 'E_CANCELLED' }));
    return (this.#banco ??= this.#abre().catch((e: unknown) => { this.#banco = null; throw e; }));
  }
  async #abre(): Promise<BancoDeRegistros> {
    await fs.mkdir(this.#dir, { recursive: true });
    const banco = bancoDe(this.#dir, this.#guarda);
    try { await banco.ready(); return banco; } catch (e) {
      await banco.close().catch(() => {});
      throw e;
    }
  }

  /**
   * O registro de chave `key`, criado se ainda não existe. Com `par` ele é meu, e dá para escrever; sem, é a cópia do de
   * outra pessoa. `dono` é o lugar dele, para sempre: a chave vem de fora, e quem dissesse a de outra conversa receberia
   * o que é dela.
   */
  async abre({ key, par, dono }: { readonly key: Buffer; readonly par?: HypercoreKeyPair; readonly dono: string }): Promise<WritableCoreHandle> {
    const abrir = (): Promise<Hypercore> => this.#sessao(key, par);
    const s = await abrir();
    const dito = (await s.getUserData(DONO))?.toString('utf8');
    if (dito === undefined) await s.setUserData(DONO, Buffer.from(dono, 'utf8'));
    else if (dito !== dono) {
      await this.#solta(s, key);
      throw Object.assign(new Error('este registro é de outro lugar'), { code: 'E_WRONG_COMMUNITY' });
    }
    return new CoreHandleImpl(s, abrir, { fecha: (x) => this.#solta(x, key), apagou: () => { this.#agenda(); } });
  }
  async #sessao(key: Buffer, par?: HypercoreKeyPair): Promise<Hypercore> {
    const nome = key.toString('hex');
    const banco = await this.#pronto();
    // Dois ao mesmo tempo sobre os mesmos dados se atropelam: o de antes termina de fechar primeiro.
    while (this.#fechando.has(nome)) await this.#fechando.get(nome);
    let x = this.#abertos.get(nome);
    if (x === undefined) {
      x = { core: Hypercore.createCore(banco, { key, compat: par !== undefined, eagerUpgrade: true, allowFork: true, ...(par === undefined ? {} : { keyPair: par }) }), sessoes: [] };
      this.#abertos.set(nome, x);
    }
    const { core, sessoes } = x;
    const s = new Hypercore(null, null, { core, sessions: sessoes, ...(par === undefined ? {} : { keyPair: par }) });
    // Vale também para quando é o próprio Hypercore que fecha todas, ao ver um registro bifurcado.
    s.on('close', () => {
      if (sessoes.length > 0 || this.#abertos.get(nome)?.core !== core) return;
      this.#abertos.delete(nome);
      const p = core.close().catch(() => {}).finally(() => { if (this.#fechando.get(nome) === p) this.#fechando.delete(nome); });
      this.#fechando.set(nome, p);
    });
    await s.ready();
    return s;
  }
  async #solta(s: Hypercore, key: Buffer): Promise<void> {
    await s.close();
    await this.#fechando.get(key.toString('hex'));
  }

  /** O registro sai daqui inteiro. Quem o usava já o fechou. */
  async apaga(key: Buffer): Promise<void> {
    const banco = await this.#pronto();
    if (!(await banco.hasCore(crypto.discoveryKey(key)))) return;
    await (await this.#sessao(key)).purge();
    this.#agenda();
  }

  // ── O espaço do que foi apagado ───────────────────────────────────────────────────────

  #agenda(): void {
    if (this.#fechada) return;
    clearTimeout(this.#vaiArrumar ?? undefined);
    this.#vaiArrumar = setTimeout(() => { this.#vaiArrumar = null; void this.arruma().catch(() => {}); }, ARRUMA_MS).unref();
  }
  /** Devolve ao disco o espaço do que foi apagado. Sem lugar para isso, fica para a próxima vez. */
  arruma(): Promise<void> {
    if (this.#banco === null) return Promise.resolve();
    return (this.#arrumando ??= this.#arruma().finally(() => { this.#arrumando = null; }));
  }
  async #arruma(): Promise<void> {
    const banco = await this.#pronto();
    const mede = async (nome: string): Promise<number> => Number(await banco.db.getProperty(`rocksdb.${nome}`));
    const cabe = async (bytes: number): Promise<boolean> => {
      const { bavail, bsize } = await fs.statfs(this.#dir);
      return bavail * bsize > bytes + FOLGA;
    };
    if (!(await cabe(await mede('total-sst-files-size')))) return;
    // O arquivo em que nada mais vale sai já aqui.
    await banco.compact();
    const sobra = await mede('live-blob-file-garbage-size');
    const todo = await mede('live-blob-file-size');
    if (sobra >= SOBRA.bytes && sobra >= todo * SOBRA.parte && (await cabe(todo - sobra))) await banco.compact({ reclaim: true });
  }

  /** Volta com tudo solto: quem apaga a pasta em seguida não encontra nada aberto. */
  async close(): Promise<void> {
    this.#fechada = true;
    clearTimeout(this.#vaiArrumar ?? undefined);
    const banco = await this.#banco?.catch(() => null);
    await Promise.allSettled([...this.#abertos.values()].flatMap((x) => x.sessoes.map((s) => s.close())));
    await Promise.all([...this.#fechando.values()]);
    await banco?.close();
  }
}
