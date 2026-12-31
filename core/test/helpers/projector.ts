// Na entrada do projetor vêm decisões na ordem escolhida pelo consenso. Para exercitar o
// banco em separado, interpretamos registros assinados e escolhemos os cortes no próprio teste.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openViewDb } from '../../src/l0/view/index.ts';
import { foldRecord, type DecisionState, type RawRecord } from '../../src/l1/fold/index.ts';
import { inicial, type Lugar, type Ponto } from '../../src/l1/ordem/index.ts';
import { Projector, deBlob, emBlob, type ProjectorOptions } from '../../src/l1/projector/index.ts';
import { keypairFromSeed } from './world.ts';

export const BUILD_A = 'build-a';
export const BUILD_B = 'build-b';
export const chave = keypairFromSeed('core').publicKey;
export const tempDir = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'));
export const serializeDs = (ds: DecisionState): Buffer => emBlob({ ...inicial(Buffer.from(ds.communityId, 'hex')), ds });
export const deserializeDs = (b: Buffer): DecisionState => deBlob(b).ds;

export function setup(log: readonly RawRecord[]) {
  const dir = tempDir();
  const view = openViewDb(path.join(dir, 'view.db'));
  return {
    view, communityId: chave.toString('hex'), log,
    close() {
      view.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const inicio = (): Ponto => ({ n: 0, h: 0, topo: '', rol: Buffer.alloc(32), e: inicial(chave) });

export function interpreta(log: readonly RawRecord[], de = inicio()) {
  const itens: Lugar[] = [];
  let ponto = de;
  for (const rec of log) {
    const res = foldRecord(ponto.e.ds, rec, ponto.n);
    if (res.panico !== undefined) throw new Error(res.panico);
    const rol = createHash('sha256').update(ponto.rol).update(String(rec.hostTs)).update(rec.envelope).digest();
    itens.push({ res, rol });
    const n = ponto.n + 1;
    ponto = { n, h: n, topo: rol.toString('hex'), rol, e: { ...ponto.e, seq: n, ds: res.next } };
  }
  return { desde: de.n, itens, firmes: itens.length, ponto };
}

export function projeta(h: ReturnType<typeof setup>, opts: ProjectorOptions = { foldBuildId: BUILD_A }): DecisionState {
  const p = new Projector(h.view, h.communityId, opts);
  const de = p.abre();
  if (de === null) p.zera(h.log.length);
  const lote = interpreta(h.log.slice(de?.n ?? 0), de ?? inicio());
  p.sincroniza(lote);
  p.fecha();
  return lote.ponto.e.ds;
}
