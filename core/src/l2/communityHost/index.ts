// `communityHost` — L2. Admissão serializada e group commit de §11.4/§11.5.
//
// A porta de transporte é injetada por L3. O host decide contra o `DecisionState` em memória,
// mas mantém o append fora da seção crítica para que o grupo possa crescer.

import {
  foldRecord,
  type DecisionState,
  type FoldResult,
} from '../../l1/fold/index.ts';

export { ConfirmacaoDoLog, type ObservacaoDoLog } from './confirmacao.ts';

export type AppendableCore = {
  readonly length: number;
  append(blocks: readonly Uint8Array[]): Promise<void>;
};

export type HostSubmitOk = { readonly ok: true; readonly seq: number; readonly hostTs: number };
export type HostSubmitErr = { readonly ok: false; readonly code: string };
export type HostSubmitResult = HostSubmitOk | HostSubmitErr;

export type HostAdmissionOptions = {
  readonly core: AppendableCore;
  readonly state: DecisionState;
  /**
   * §11.4 (emenda de 2026-12-25) — o `DS` que o projector tirou do log até agora. O log do host
   * também cresce por replicação: quem restaura o backup (§5.5) abre a comunidade com o log
   * vazio, e ele volta dos membros. Sem isto a admissão decidia para sempre contra o estado da
   * abertura.
   */
  readonly projetado?: () => DecisionState;
  /**
   * §5.5 (emenda de 2026-12-25) — o log que voltou dos membros é mesmo o mais novo? Enquanto
   * não se sabe, o host não escreve. Ausente = o log nunca saiu daqui.
   */
  readonly logConfirmado?: () => boolean;
  readonly makeHostRecord: (envelope: Uint8Array, hostTs: number) => Uint8Array;
  readonly now?: () => number;
  readonly groupWindowMs?: number;
  readonly groupMax?: number;
  readonly queueDepth?: number;
  /**
   * §11.4 "Relógio quebrado no host" (fecha `DS-29`) — `P2P_HOST_CLOCK_ALARM_MS` de §27.2.
   * Com `now() < lastHostTs − clockAlarmMs` o host NÃO para de aceitar: carimba com
   * `lastHostTs` (R-1, já feito pelo `max` abaixo) e avisa. Default 300 000.
   */
  readonly clockAlarmMs?: number;
  /**
   * Chamado nas TRANSIÇÕES: ao entrar em suspeita com o atraso observado, e ao sair dela com
   * `null`. Por transição, e não por submissão: um relógio atrasado uma hora atrasa todas
   * as submissões da hora, e o aviso é um só.
   */
  readonly onClockSuspect?: (skewMs: number | null) => void;
  /**
   * §11.4 passo 5 (emenda de 2026-12-01, B65) — de que o append falhou: `E_STORAGE_FULL` só
   * quando faltou espaço, `E_INTERNAL` no resto. Quem compõe responde pelo `statfs` do volume
   * (o RocksDB não traz errno) e põe o núcleo em `full`. Sem o gancho, o desfecho antigo.
   */
  readonly classificarFalha?: (err: unknown) => Promise<'E_STORAGE_FULL' | 'E_INTERNAL' | null>;
  /**
   * §18.9 (emenda de 2026-12-02, B70) — o log desta comunidade divergiu e ninguém escolheu
   * ainda a cópia que fica. O host recusa toda submissão com `E_COMMUNITY_FORKED`, que a fila
   * de quem escreveu retenta: appendar agora aprofundaria o ramo que pode ser o descartado.
   */
  readonly bifurcada?: () => boolean;
};

/** §27.2 `P2P_HOST_CLOCK_ALARM_MS` no default. */
export const HOST_CLOCK_ALARM_MS_DEFAULT = 300_000;

export type HostMetrics = {
  admitted: number;
  rejected: number;
  groups: number;
  groupedRecords: number;
  largestGroup: number;
  appendFailures: number;
};

type Pending = {
  readonly seq: number;
  readonly hostTs: number;
  readonly record: Uint8Array;
  readonly resolve: (result: HostSubmitResult) => void;
};

type Group = {
  readonly before: DecisionState;
  state: DecisionState;
  readonly pending: Pending[];
};

type Decision =
  | { readonly immediate: HostSubmitResult }
  | { readonly pending: Promise<HostSubmitResult> }
  | { readonly wait: Promise<void> };

export class HostAdmission {
  readonly #core: AppendableCore;
  readonly #projetado: (() => DecisionState) | undefined;
  readonly #logConfirmado: () => boolean;
  readonly #makeHostRecord: HostAdmissionOptions['makeHostRecord'];
  readonly #now: () => number;
  readonly #groupWindowMs: number;
  readonly #groupMax: number;
  readonly #queueDepth: number;
  readonly #clockAlarmMs: number;
  readonly #onClockSuspect: ((skewMs: number | null) => void) | undefined;
  readonly #classificarFalha: HostAdmissionOptions['classificarFalha'];
  readonly #bifurcada: () => boolean;
  #clockSkewMs: number | null = null;
  readonly metrics: HostMetrics = {
    admitted: 0,
    rejected: 0,
    groups: 0,
    groupedRecords: 0,
    largestGroup: 0,
    appendFailures: 0,
  };
  #committed: DecisionState;
  #group: Group | null = null;
  #timer: NodeJS.Timeout | null = null;
  #critical: Promise<void> = Promise.resolve();
  #flushScheduled: Promise<void> | null = null;
  #commitInFlight: Promise<void> | null = null;
  #queued = 0;

  constructor(options: HostAdmissionOptions) {
    this.#core = options.core;
    this.#committed = options.state;
    this.#projetado = options.projetado;
    this.#logConfirmado = options.logConfirmado ?? (() => true);
    this.#makeHostRecord = options.makeHostRecord;
    this.#now = options.now ?? Date.now;
    this.#groupWindowMs = options.groupWindowMs ?? 4;
    this.#groupMax = options.groupMax ?? 64;
    this.#queueDepth = options.queueDepth ?? 512;
    this.#clockAlarmMs = options.clockAlarmMs ?? HOST_CLOCK_ALARM_MS_DEFAULT;
    this.#onClockSuspect = options.onClockSuspect;
    this.#classificarFalha = options.classificarFalha;
    this.#bifurcada = options.bifurcada ?? (() => false);
  }

  get state(): DecisionState {
    return this.#committed;
  }

  /**
   * §11.4 — quanto o relógio desta máquina estava atrás do `lastHostTs` do log na última
   * submissão, quando passou do limiar; `null` fora da suspeita. É a fonte do aviso da
   * interface do host (`query.communities` → `clockSkewMs`).
   */
  get clockSkewMs(): number | null {
    return this.#clockSkewMs;
  }

  #observarRelogio(agora: number, lastHostTs: number): void {
    const atraso = lastHostTs - agora;
    const suspeito = atraso > this.#clockAlarmMs ? atraso : null;
    const mudou = (suspeito === null) !== (this.#clockSkewMs === null);
    this.#clockSkewMs = suspeito;
    if (mudou) this.#onClockSuspect?.(suspeito);
  }

  async submit(envelope: Uint8Array): Promise<HostSubmitResult> {
    if (this.#bifurcada()) return { ok: false, code: 'E_COMMUNITY_FORKED' };
    if (this.#queued >= this.#queueDepth) return { ok: false, code: 'E_BUSY' };
    this.#queued++;
    try {
      for (;;) {
        const decision = await this.#runCritical(() => this.#decide(envelope));
        if ('wait' in decision) {
          await decision.wait.catch(() => {});
          continue;
        }
        if ('immediate' in decision) return decision.immediate;
        return decision.pending;
      }
    } finally {
      this.#queued--;
    }
  }

  async drain(): Promise<void> {
    const scheduled = await this.#runCritical(() => {
      this.#closeGroup();
      return { promise: this.#flushScheduled };
    });
    if (scheduled.promise !== null) await scheduled.promise.catch(() => {});
    const flight = await this.#runCritical(() => ({ promise: this.#commitInFlight }));
    if (flight.promise !== null) await flight.promise.catch(() => {});
  }

  /**
   * O `DS` na cabeça do log, ou `null` enquanto o log não está inteiro aqui: vazio, porque a
   * comunidade acabou de ser restaurada; com blocos anunciados que ainda não foram baixados e
   * interpretados; ou inteiro, mas sem se saber se outro membro tem mais. Decidir nesse
   * meio-tempo numeraria a op por um estado que não é o do log — e escreveria por cima da
   * história que os membros guardam.
   */
  #naCabeca(): DecisionState | null {
    const projetado = this.#projetado?.();
    if (projetado !== undefined && projetado.interpretedSeq > this.#committed.interpretedSeq) {
      this.#committed = projetado;
    }
    if (!this.#logConfirmado()) return null;
    const cabeca = this.#core.length - 1;
    return cabeca >= 0 && this.#committed.interpretedSeq === cabeca ? this.#committed : null;
  }

  #decide(envelope: Uint8Array): Decision {
    if (this.#flushScheduled !== null) return { wait: this.#flushScheduled };
    if (this.#commitInFlight !== null) return { wait: this.#commitInFlight };
    let group = this.#group;
    if (group === null) {
      const base = this.#naCabeca();
      if (base === null) return { immediate: { ok: false, code: 'E_HOST_UNAVAILABLE' } };
      group = { before: base, state: base, pending: [] };
    }
    const agora = this.#now();
    this.#observarRelogio(agora, group.state.lastHostTs);
    const hostTs = Math.max(agora, group.state.lastHostTs);
    const seq = group.state.interpretedSeq + 1;
    const raw = this.#makeHostRecord(envelope, hostTs);
    let result: FoldResult;
    try {
      result = foldRecord(group.state, raw, seq);
    } catch {
      result = { decision: 'REJECTED', reason: 'E_INTERNAL', effects: [], next: group.state };
    }
    if (result.decision !== 'APPLIED') {
      this.metrics.rejected++;
      return { immediate: { ok: false, code: result.reason ?? 'E_INTERNAL' } };
    }

    // Só um grupo com reserva fica aberto: vazio, ele guardaria a base de antes de o log andar.
    this.#group = group;
    group.state = result.next;
    const pending = new Promise<HostSubmitResult>((resolve) => {
      group.pending.push({ seq, hostTs, record: raw, resolve });
    });
    if (group.pending.length >= this.#groupMax) this.#closeGroup();
    else if (this.#timer === null) {
      this.#timer = setTimeout(() => this.#closeGroup(), this.#groupWindowMs);
      this.#timer.unref?.();
    }
    return { pending };
  }

  #closeGroup(): void {
    if (this.#group === null || this.#group.pending.length === 0 || this.#flushScheduled !== null) return;
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    const run = this.#flushGroup();
    let scheduled!: Promise<void>;
    scheduled = run.finally(() => {
      if (this.#flushScheduled === scheduled) this.#flushScheduled = null;
    });
    this.#flushScheduled = scheduled;
  }

  async #flushGroup(): Promise<void> {
    const taken = await this.#runCritical(() => {
      if (this.#group === null || this.#group.pending.length === 0) return null;
      const group = this.#group;
      this.#group = null;
      let flight!: Promise<void>;
      flight = this.#appendGroup(group).finally(async () => {
        await this.#runCritical(() => {
          if (this.#commitInFlight === flight) this.#commitInFlight = null;
        });
      });
      this.#commitInFlight = flight;
      return { flight };
    });
    if (taken !== null) await taken.flight;
  }

  async #appendGroup(group: Group): Promise<void> {
    // O log andou por replicação dentro da janela do grupo: as decisões foram tomadas contra uma
    // cabeça que não existe mais. Nada foi escrito, e quem mandou tenta de novo.
    if (this.#core.length !== group.before.interpretedSeq + 1) {
      for (const pending of group.pending) pending.resolve({ ok: false, code: 'E_HOST_UNAVAILABLE' });
      return;
    }
    try {
      await this.#core.append(group.pending.map((pending) => pending.record));
      this.metrics.groups++;
      this.metrics.groupedRecords += group.pending.length;
      this.metrics.largestGroup = Math.max(this.metrics.largestGroup, group.pending.length);
      await this.#runCritical(() => {
        this.#committed = group.state;
      });
      this.metrics.admitted += group.pending.length;
      for (const pending of group.pending) pending.resolve({ ok: true, seq: pending.seq, hostTs: pending.hostTs });
    } catch (err) {
      this.metrics.appendFailures++;
      const code =
        this.#classificarFalha === undefined
          ? 'E_STORAGE_FULL'
          : ((await this.#classificarFalha(err).catch(() => null)) ?? 'E_INTERNAL');
      for (const pending of group.pending) pending.resolve({ ok: false, code });
    }
  }

  #runCritical<T>(fn: () => T): Promise<T> {
    const previous = this.#critical;
    let release!: () => void;
    this.#critical = new Promise<void>((resolve) => {
      release = resolve;
    });
    return previous.then(fn).finally(release);
  }
}
