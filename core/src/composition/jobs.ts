// O que o núcleo faz de tempos em tempos (§22): os serviços espaçados e os laços curtos. Aqui mora só a **cadência** e o
// cancelamento; o que cada um faz é de quem o faz.
//
// Quase ninguém deixa o app aberto o dia inteiro: contado só da abertura, o que é diário nunca rodaria. Por isso a última
// vez de cada serviço fica guardada, e o que venceu enquanto o app estava fechado roda pouco depois de ele abrir.
//
// Quem torna o trabalho periódico é o rearme depois de cada execução, e é ele que impede sobreposição: o próximo prazo só
// começa quando o anterior terminou. Nenhum sobrevive ao fechamento do núcleo (§22.5): `stop()` é chamado pelo `close` do
// runtime. O relógio é injetado: num teste ele não anda sozinho, e quem dispara é `runNow`, que é o mesmo caminho.

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
/** O que venceu com o app fechado espera a abertura terminar, e roda um de cada vez. */
const PRIMEIRO_MS = 4 * MINUTO;
const ENTRE_MS = MINUTO;

/** §22.2 — os serviços espaçados. */
export const JOB_INTERVALS = {
  'invite.topicSweep': 15 * MINUTO,
  'staging.gc': DIA,
  'removed.purge': DIA,
  'db.maintenance': DIA,
  'log.rotate': DIA,
  'blob.gc': DIA,
} as const;
export type JobName = keyof typeof JOB_INTERVALS;

/** §22.1 — os laços curtos. */
export const LOOP_INTERVALS = {
  /** O registro central de §24.3 é gravado de uma vez, e não a cada medida. */
  'metrics.flush': 10_000,
  /** §17.3 — fecha o que venceu no repasse de mídia. O que é de quem saiu da sala já fechou na hora. */
  'media.sweep': 30_000,
} as const;
export type LoopName = keyof typeof LOOP_INTERVALS;

export type RunnerDeps<K extends string> = {
  schedule(fn: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  readonly bodies: { readonly [P in K]?: () => void | Promise<void> };
  /** Uma falha não derruba o núcleo: a próxima vez tenta de novo. */
  onError?(name: K, err: unknown): void;
  /** Quando cada um rodou por último, nesta abertura ou noutra. */
  readonly memoria?: { agora(): number; ultima(name: K): number | null; rodou(name: K, em: number): void };
};
export type Runner<K extends string> = {
  runNow(name: K): Promise<void>;
  stop(): void;
};
export type JobRunner = Runner<JobName>;
export type LoopRunner = Runner<LoopName>;

function startPeriodic<K extends string>(intervals: Readonly<Record<K, number>>, deps: RunnerDeps<K>): Runner<K> {
  let parado = false;
  const armados = new Map<K, unknown>();
  const { memoria } = deps;
  const runNow = async (name: K): Promise<void> => {
    if (parado) return;
    // Anotado antes: se o serviço derrubar o app, a próxima abertura não cai no mesmo buraco.
    memoria?.rodou(name, memoria.agora());
    try { await deps.bodies[name]?.(); } catch (e) { deps.onError?.(name, e); }
  };
  const armar = (nome: K, ms: number): void => {
    if (!parado) armados.set(nome, deps.schedule(() => { void runNow(nome).finally(() => { armar(nome, intervals[nome]); }); }, ms));
  };
  let vencidos = 0;
  for (const nome of Object.keys(intervals) as K[]) {
    if (deps.bodies[nome] === undefined) continue;
    const desde = memoria === undefined ? 0 : memoria.agora() - (memoria.ultima(nome) ?? -Infinity);
    // Um relógio que andou para trás não pode adiar o serviço por anos.
    const falta = desde < 0 ? intervals[nome] : intervals[nome] - desde;
    armar(nome, memoria === undefined || falta > PRIMEIRO_MS ? falta : PRIMEIRO_MS + ENTRE_MS * vencidos++);
  }
  return {
    runNow,
    stop: () => {
      parado = true;
      for (const h of armados.values()) deps.cancel(h);
      armados.clear();
    },
  };
}

export const startJobs = (deps: RunnerDeps<JobName>): JobRunner => startPeriodic(JOB_INTERVALS, deps);
export const startLoops = (deps: RunnerDeps<LoopName>): LoopRunner => startPeriodic(LOOP_INTERVALS, deps);
