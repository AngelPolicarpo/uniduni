/**
 * B65 — disco cheio durante a escrita (emenda de 2026-12-01: §11.4 passo 5, §15.2, §27.2).
 *
 * **Por que existe.** O armazenamento dos cores (RocksDB, sob o `hypercore`) guarda o erro de
 * "sem espaço" e recusa toda escrita seguinte **mesmo depois que o espaço volta**: tentar de
 * novo não solta, esperar não solta, o `suspend()`/`resume()` da biblioteca não solta — só
 * fechar e reabrir o core. Medido com volume cheio de verdade (tmpfs) contra o núcleo
 * compilado: o host que encheu o disco uma vez recusava a comunidade inteira com
 * `E_STORAGE_FULL` até alguém reiniciar o app, e a réplica do membro parava de baixar sem
 * aviso nenhum. Reaberto, o log estava íntegro e a fila saía inteira, em ordem.
 *
 * O SQLite (`manifest.db`, `view.db`) volta sozinho; o RocksDB não. Daí as três peças:
 *
 * 1. **Classificar.** Falha de escrita vira `E_STORAGE_FULL` quando é falta de espaço e
 *    `E_INTERNAL` quando não é (§11.4 passo 5 sempre admitiu os dois; o código respondia o
 *    primeiro para tudo). O errno do SO e o `SQLITE_FULL` dizem por si. O RocksDB não traz
 *    errno — no Windows a causa vem no texto localizado do sistema —, então o veredito
 *    nesse caso é do `statfs` do volume do `dataDir`, abaixo da folga de §27.2.
 * 2. **Nomear.** Na primeira falha de espaço o núcleo entra em `full` (`CoreStatus.storage`,
 *    evento `core.storage`), e a tela diz o que houve em vez de "enviando" para sempre.
 * 3. **Recuperar.** Em `full`, confere o volume a cada `CONFERENCIA_DE_ESPACO_MS` (§27.4).
 *    Quando aparece a folga inteira além do que havia na falha, pede o reinício pelo caminho de §15.2 — encerramento limpo,
 *    código 0, fora da cota de três reinícios — e o núcleo novo reabre todos os cores. O
 *    reinício é sempre, depois de um episódio: com o disco cheio, qualquer escrita de fundo
 *    (réplica, WAL, compactação) pode ter falhado sem que ninguém a observe, e só reabrir
 *    garante que nenhum core ficou travado.
 *
 * Mora na composição porque fala com o SO (`statfs`) e com quem reinicia o processo; as
 * camadas recebem só o gancho injetado.
 */
import fs from 'node:fs';

/** Códigos que já dizem "sem espaço" por si: errno do SO e o do SQLite. */
const SEM_ESPACO = new Set(['ENOSPC', 'EDQUOT', 'EFBIG', 'SQLITE_FULL']);

/** Texto do SO que o RocksDB repassa como causa (Linux e Windows em inglês). */
const TEXTO_SEM_ESPACO = /No space left on device|not enough space on the disk|Disk quota exceeded/i;

/** §27.4 — cadência da conferência do volume enquanto o núcleo está em `full`. */
export const CONFERENCIA_DE_ESPACO_MS = 5_000;

/** O erro e o que ele embrulha: `cause` e `AggregateError.errors` (o rocksdb-native usa os dois). */
function* cadeia(err: unknown, profundidade = 0): Generator<unknown> {
  if (err === null || err === undefined || profundidade > 8) return;
  yield err;
  if (typeof err !== 'object') return;
  const e = err as { cause?: unknown; errors?: unknown };
  if (e.cause !== undefined) yield* cadeia(e.cause, profundidade + 1);
  if (Array.isArray(e.errors)) for (const x of e.errors) yield* cadeia(x, profundidade + 1);
}

function codigoDe(e: unknown): string | null {
  if (e === null || typeof e !== 'object') return null;
  const code = (e as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** O erro (ou algo que ele embrulha) declara falta de espaço. */
export function semEspacoDeclarado(err: unknown): boolean {
  for (const e of cadeia(err)) {
    const code = codigoDe(e);
    if (code !== null && SEM_ESPACO.has(code)) return true;
    if (e instanceof Error && TEXTO_SEM_ESPACO.test(e.message)) return true;
  }
  return false;
}

/**
 * Falha de escrita do armazenamento: o "sem espaço" declarado, ou a recusa do RocksDB
 * (`Batch was not applied`, sem errno). Qualquer outra coisa não é assunto deste módulo.
 */
export function falhaDeArmazenamento(err: unknown): boolean {
  if (semEspacoDeclarado(err)) return true;
  for (const e of cadeia(err)) {
    if (e instanceof Error && e.message === 'Batch was not applied') return true;
  }
  return false;
}

/** Bytes livres para este usuário no volume de `dir`; `null` se o SO não responder. */
export async function espacoLivre(dir: string): Promise<number | null> {
  try {
    const s = await fs.promises.statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

/**
 * `ok`: nada a declarar. `full`: uma escrita falhou por falta de espaço e o volume ainda está
 * abaixo da folga. `recovering`: a folga voltou e o núcleo está saindo para reabrir os cores.
 */
export type EstadoDoEspaco = 'ok' | 'full' | 'recovering';

export type VigiaDeEspacoDeps = {
  /** O `dataDir`: é o volume dele que enche. */
  readonly dir: string;
  /** §27.2 `P2P_STORAGE_RESUME_FREE_BYTES`. */
  readonly folgaBytes: number;
  readonly cadenciaMs?: number;
  readonly livre?: (dir: string) => Promise<number | null>;
  readonly agendar?: (fn: () => void, ms: number) => unknown;
  readonly cancelar?: (handle: unknown) => void;
  /** Transição de estado — vira `core.storage` e o log de §24.1. */
  readonly aoMudar: (estado: EstadoDoEspaco, livre: number | null) => void;
  /** A folga voltou: o núcleo pede o reinício de §15.2. Chamado uma vez. */
  readonly aoRecuperar: () => void;
};

export class VigiaDeEspaco {
  readonly #deps: VigiaDeEspacoDeps;
  readonly #livre: (dir: string) => Promise<number | null>;
  readonly #agendar: (fn: () => void, ms: number) => unknown;
  readonly #cancelar: (handle: unknown) => void;
  #estado: EstadoDoEspaco = 'ok';
  /** Bytes livres que encerram o episódio: o que havia na falha mais a folga. */
  #alvo = 0;
  #timer: unknown = null;
  #fechado = false;

  constructor(deps: VigiaDeEspacoDeps) {
    this.#deps = deps;
    this.#livre = deps.livre ?? espacoLivre;
    this.#agendar =
      deps.agendar ??
      ((fn, ms) => {
        const t = setTimeout(fn, ms);
        t.unref?.();
        return t;
      });
    this.#cancelar = deps.cancelar ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  get estado(): EstadoDoEspaco {
    return this.#estado;
  }

  /** O volume comporta `bytes` e ainda deixa a folga? Usado antes de gravar anexo (§13.2). */
  async cabe(bytes: number): Promise<boolean> {
    const livre = await this.#livre(this.#deps.dir);
    if (livre === null) return true; // sem resposta do SO, quem decide é a escrita
    return livre - bytes >= this.#deps.folgaBytes;
  }

  /**
   * Classifica uma falha. `null` quando não é falha de armazenamento — o chamador segue com o
   * tratamento que já tinha. Falta de espaço também põe o núcleo em `full`.
   */
  async classificar(err: unknown): Promise<'E_STORAGE_FULL' | 'E_INTERNAL' | null> {
    if (!falhaDeArmazenamento(err)) return null;
    const livre = await this.#livre(this.#deps.dir);
    if (!semEspacoDeclarado(err) && (livre === null || livre >= this.#deps.folgaBytes)) return 'E_INTERNAL';
    this.#entrar(livre);
    return 'E_STORAGE_FULL';
  }

  /** "Tentar agora" da faixa: confere já, sem esperar a cadência. */
  async conferirAgora(): Promise<EstadoDoEspaco> {
    if (this.#estado !== 'full') return this.#estado;
    if (this.#timer !== null) {
      this.#cancelar(this.#timer);
      this.#timer = null;
    }
    return await this.#conferir();
  }

  fechar(): void {
    this.#fechado = true;
    if (this.#timer !== null) this.#cancelar(this.#timer);
    this.#timer = null;
  }

  #entrar(livre: number | null): void {
    if (this.#estado !== 'ok' || this.#fechado) return;
    // A volta é medida contra o que havia NA FALHA, não contra zero: o RocksDB pode recusar
    // com espaço sobrando (pré-alocação do WAL), e reiniciar com o mesmo espaço só repetiria
    // a falha. Precisa ter aparecido a folga inteira além disso.
    this.#alvo = (livre ?? 0) + this.#deps.folgaBytes;
    this.#estado = 'full';
    this.#deps.aoMudar('full', livre);
    this.#agendarConferencia();
  }

  #agendarConferencia(): void {
    if (this.#fechado || this.#timer !== null) return;
    this.#timer = this.#agendar(() => {
      this.#timer = null;
      void this.#conferir();
    }, this.#deps.cadenciaMs ?? CONFERENCIA_DE_ESPACO_MS);
  }

  async #conferir(): Promise<EstadoDoEspaco> {
    if (this.#estado !== 'full' || this.#fechado) return this.#estado;
    const livre = await this.#livre(this.#deps.dir);
    // Reconferido depois do `await`: o botão e a cadência podem ter perguntado juntos, e só
    // um deles pode pedir o reinício.
    if (this.#estado !== 'full' || this.#fechado) return this.#estado;
    if (livre !== null && livre >= this.#alvo) {
      this.#estado = 'recovering';
      this.#deps.aoMudar('recovering', livre);
      this.#deps.aoRecuperar();
      return this.#estado;
    }
    this.#agendarConferencia();
    return this.#estado;
  }
}
