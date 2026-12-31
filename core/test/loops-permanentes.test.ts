import assert from 'node:assert/strict';
import { it } from 'node:test';
import { JOB_INTERVALS, LOOP_INTERVALS, startJobs, startLoops } from '../src/composition/jobs.ts';

it('o próximo ciclo de mídia só começa quando o anterior termina e o fechamento cancela os dois relógios', async () => {
  const fila = new Map<number, () => void>();
  let solta!: () => void;
  const feito = new Promise<void>((resolve) => { solta = resolve; });
  const erros: string[] = [];
  const r = startLoops({
    schedule(fn, ms) { fila.set(ms, fn); return ms; },
    cancel(h) { fila.delete(h as number); },
    bodies: { 'metrics.flush': () => { throw new Error('falha'); }, 'media.sweep': () => feito },
    onError: (nome) => erros.push(nome),
  });
  assert.deepEqual([...fila.keys()], [10_000, 30_000]);
  const antes = fila.get(LOOP_INTERVALS['media.sweep'])!;
  antes();
  await r.runNow('metrics.flush');
  assert.deepEqual(erros, ['metrics.flush']);
  assert.equal(fila.get(30_000), antes);
  r.stop();
  solta();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(fila.size, 0);
  await r.runNow('metrics.flush');
  assert.equal(erros.length, 1);
});

it('o serviço vencido registra a tentativa antes de rodar e um relógio atrasado não adia a limpeza indefinidamente', async () => {
  const prazos: number[] = [];
  const registros: string[] = [];
  const r = startJobs({
    schedule(_fn, ms) { prazos.push(ms); return ms; },
    cancel() {},
    memoria: { agora: () => 100, ultima: (n) => n === 'blob.gc' ? 999_999 : null, rodou: (n) => registros.push(n) },
    bodies: { 'staging.gc': () => { registros.push('corpo'); }, 'blob.gc': () => {} },
  });
  assert.ok(prazos[0]! < JOB_INTERVALS['staging.gc']);
  assert.equal(prazos[1], JOB_INTERVALS['blob.gc']);
  await r.runNow('staging.gc');
  assert.deepEqual(registros, ['staging.gc', 'corpo']);
  r.stop();
});
