// O log estruturado de §24.1 e o registro central de métricas de §24.3 — raiz de
// composição: junta o formato do arquivo, a redação obrigatória de §24.2 e os contadores
// que vivem espalhados pelos detentores de estado.
//
// §24.2 é **allowlist**, não blocklist: um campo novo não aparece no log até entrar na
// lista. O formato de linha é fechado (`ts`, `level`, `scope`, `msg` + opcionais), então a
// redação aqui é estrutural — não há como um chamador inventar campo.
//
// As métricas de §24.3 não têm campo no formato de §24.1 (a tabela é fechada), então o
// destino delas NÃO é o NDJSON: é o registro em memória que `diag.snapshot`/`diag.run`
// servem (§15.4) — o "registro central" que o módulo `diagnostics` declarou esperar da
// composição. `metrics.flush` (§22.1) é quem comete nele o estado dos detentores.

import fs from 'node:fs';
import path from 'node:path';

import type { LogLevel } from '../l0/config/index.ts';
import type { HistogramSummary, MetricsSnapshot } from '../l2/diagnostics/index.ts';

export type { MetricsSnapshot };

/**
 * Níveis de §24.1. `debug` fica desligado em produção; `trace` não tem produtor nesta fase,
 * mas é nível de filtro válido de `P2P_LOG_LEVEL` (§27.2) — pedir `trace` é pedir tudo.
 */
export type { LogLevel };

const LEVELS: Readonly<Record<LogLevel, number>> = { error: 0, warn: 1, info: 2, debug: 3, trace: 4 };

/**
 * Campos opcionais de §24.1 — a allowlist INTEIRA. Qualquer outra chave passada por um
 * produtor é descartada antes de tocar o arquivo: blocklist esquece o campo novo (T-39),
 * allowlist não.
 */
const ALLOWED_FIELDS = ['communityId', 'channelId', 'opId', 'kind', 'seq', 'durMs', 'code', 'epoch'] as const;

/**
 * §24.2 "allowlist explícita **por escopo**" (emenda de 2026-12-01, B82) — `config.invalid`
 * de §27.2 precisa dizer qual chave, o que foi pedido e o que valeu, e esses campos só
 * existem no escopo `config`. O valor de uma chave que pode ser caminho nunca chega aqui: o
 * registro de configuração o troca por `(omitido)` antes.
 */
const CAMPOS_POR_ESCOPO: Readonly<Record<string, readonly string[]>> = {
  config: ['key', 'given', 'used', 'source'],
};

export type LogFields = Partial<Record<(typeof ALLOWED_FIELDS)[number] | 'key' | 'given' | 'used' | 'source', string | number>>;

/**
 * De um erro que ninguém esperava, o que ajuda a consertar sem dizer nada de ninguém: o código, ou o tipo, e em que linha do
 * programa foi. O texto do erro fica de fora, porque pode trazer o que a pessoa escreveu (§24.2).
 */
export function qualErro(e: unknown): string {
  const { code, name, stack } = (typeof e === 'object' && e !== null ? e : {}) as Record<string, unknown>;
  if (typeof code === 'string' && code.startsWith('E_')) return code;
  const quadros = (typeof stack === 'string' ? stack.split('\n') : []).flatMap((l) => {
    const onde = /^\s+at .*?([\w.-]+\.\w+:\d+):\d+\)?$/.exec(l)?.[1];
    return onde === undefined ? [] : [{ onde, nosso: !l.includes('node_modules') && !l.includes('node:') }];
  });
  const onde = (quadros.find((q) => q.nosso) ?? quadros[0])?.onde;
  const tipo = typeof code === 'string' ? code : typeof name === 'string' ? name : typeof e;
  return onde === undefined ? tipo : `${tipo} ${onde}`;
}

/** A porta que os produtores recebem — nunca o arquivo nem o caminho dele. */
export interface LoggerPort {
  log(level: LogLevel, scope: string, msg: string, fields?: LogFields): void;
  error(scope: string, msg: string, fields?: LogFields): void;
  warn(scope: string, msg: string, fields?: LogFields): void;
  info(scope: string, msg: string, fields?: LogFields): void;
  close(): void;
}

export class NdjsonLogger implements LoggerPort {
  readonly #dir: string;
  readonly #now: () => number;
  readonly #minLevel: number;
  #linhas: string[] = [];
  #relogio: NodeJS.Timeout | null = null;

  constructor(a: { dir: string; now?: () => number; buildChannel?: string; level?: LogLevel }) {
    this.#dir = a.dir;
    this.#now = a.now ?? Date.now;
    // §27.2 `P2P_LOG_LEVEL` — o registro de configuração já resolveu o default de §24.1
    // (`info`, `debug` no canal dev). Sem nível explícito (rig), vale a mesma regra aqui.
    this.#minLevel = a.level !== undefined ? LEVELS[a.level] : LEVELS.info + (a.buildChannel === 'dev' ? 1 : 0);
  }

  error(scope: string, msg: string, fields?: LogFields): void {
    this.log('error', scope, msg, fields);
  }
  warn(scope: string, msg: string, fields?: LogFields): void {
    this.log('warn', scope, msg, fields);
  }
  info(scope: string, msg: string, fields?: LogFields): void {
    this.log('info', scope, msg, fields);
  }
  debug(scope: string, msg: string, fields?: LogFields): void {
    this.log('debug', scope, msg, fields);
  }

  log(level: LogLevel, scope: string, msg: string, fields?: LogFields): void {
    if (LEVELS[level] > this.#minLevel) return;
    // Allowlist de §24.2 — só campos da lista entram na linha, só valores primitivos.
    const permitidos: Record<string, string | number> = {};
    if (fields !== undefined) {
      const chaves = [...ALLOWED_FIELDS, ...(CAMPOS_POR_ESCOPO[scope] ?? [])] as Array<keyof LogFields>;
      for (const k of chaves) {
        const v = fields[k];
        if (typeof v === 'string' || typeof v === 'number') permitidos[k] = v;
      }
    }
    this.#linhas.push(`${JSON.stringify({ ts: this.#now(), level, scope, msg, ...permitidos })}\n`);
    // Um erro pode ser a última coisa que o núcleo diz: esse não espera.
    if (level === 'error' || this.#linhas.length >= JUNTA_ATE) this.#grava();
    else this.#relogio ??= setTimeout(() => { this.#grava(); }, JUNTA_MS).unref();
  }

  /** O nome do arquivo é a data: quem apaga os velhos é `log.rotate` (§22.2). Não conseguir gravar não derruba nada. */
  #grava(): void {
    if (this.#relogio !== null) { clearTimeout(this.#relogio); this.#relogio = null; }
    if (this.#linhas.length === 0) return;
    const texto = this.#linhas.join('');
    this.#linhas = [];
    try {
      fs.mkdirSync(this.#dir, { recursive: true });
      fs.appendFileSync(path.join(this.#dir, `core-${new Date(this.#now()).toISOString().slice(0, 10)}.ndjson`), texto, 'utf8');
    } catch {}
  }

  close(): void { this.#grava(); }
}
/** Uma gravação por linha seria uma ida ao disco a cada mensagem. */
const JUNTA_MS = 1_000;
const JUNTA_ATE = 200;

/** Logger silencioso para rigs — mesma porta, nenhum disco. */
export function silentLogger(): LoggerPort {
  return {
    log() {},
    error() {},
    warn() {},
    info() {},
    close() {},
  };
}

/**
 * Registro central das métricas de §24.3 — o que `diagnostics` pediu à composição. Chaves
 * livres no formato `<nome>.<recorte>`; a taxonomia fechada é a tabela de §24.3.
 */
export class MetricsRegistry {
  readonly #gauges = new Map<string, number>();
  readonly #counters = new Map<string, number>();
  readonly #histograms = new Map<string, { count: number; sum: number; max: number }>();

  setGauge(name: string, value: number): void {
    this.#gauges.set(name, value);
  }

  inc(name: string, by = 1): void {
    this.#counters.set(name, (this.#counters.get(name) ?? 0) + by);
  }

  observe(name: string, value: number): void {
    const h = this.#histograms.get(name) ?? { count: 0, sum: 0, max: 0 };
    h.count += 1;
    h.sum += value;
    h.max = Math.max(h.max, value);
    this.#histograms.set(name, h);
  }

  snapshot(): MetricsSnapshot {
    const histograms: Record<string, HistogramSummary> = {};
    for (const [k, v] of this.#histograms) histograms[k] = { ...v };
    return {
      gauges: Object.fromEntries(this.#gauges),
      counters: Object.fromEntries(this.#counters),
      histograms,
    };
  }
}

/** Recorte hex8 de chave pública para chaves de série — §24.2 ("chaves truncadas em 8 hex"). */
export function serieId(communityId: string): string {
  return communityId.slice(0, 8);
}
