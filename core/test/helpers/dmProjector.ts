/**
 * Cabo de testes do `dmProjector` — `view.db` real, cores em memória.
 *
 * O core é de mentira **de propósito**: o que se mede é a ordem em que os blocos **chegam** (§31.13), e um hypercore de
 * verdade não dá controle nenhum sobre isso. O que o leitor consome é o contrato `CoreHandle` de L0 — `length`, `get`,
 * `onAppend` —, e é ele que está aqui, inclusive `length` adiante do bloco disponível (buraco de replicação) e o `get`
 * que demora, com coisa nova chegando no meio.
 *
 * Os registros são os de verdade: `helpers/dm.ts` assina e cifra como §31.4 manda, e o `dmFold` é o de produto.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { CoreHandle } from '../../src/l0/corestore/index.ts';
import { dmDumpHash, dmDumpText, openViewDb, type ViewDb } from '../../src/l0/view/index.ts';
import { acksOf, clampAck, compareOrdKey, dmFoldRecord, ordSumOf, DM_ORIGINS, type DmOrdRef, type DmOrigin, type DmState } from '../../src/l1/dmFold/index.ts';
import {
  applyDmEffect,
  DmProjector,
  estadoDoCorte,
  fotosDoCorte,
  type DmCores,
  type DmCorte,
  type DmFotos,
  type DmProjectedEvent,
  type DmProjectorOptions,
} from '../../src/l1/dmProjector/index.ts';

import { dmWorld, type DmWorld } from './dm.ts';

/** Um core em memória: blocos, buracos e `append` observável. */
export class CoreFalso implements CoreHandle {
  readonly key: Buffer;
  /** Quanto o `get` demora. Sem isto, a resposta vem na mesma volta. */
  demora: (() => Promise<void>) | null = null;
  readonly #blocos: Array<Uint8Array | null> = [];
  readonly #ouvintes = new Set<() => void>();

  constructor(key: Buffer) { this.key = key; }

  get length(): number { return this.#blocos.length; }

  async get(seq: number): Promise<Uint8Array | null> {
    if (this.demora !== null) await this.demora();
    return this.#blocos[seq] ?? null;
  }
  onAppend(listener: () => void): () => void {
    this.#ouvintes.add(listener);
    return () => this.#ouvintes.delete(listener);
  }
  /** Entrega blocos. Cada `null` é um buraco: conta no `length`, e o `get` devolve `null`. */
  push(...recs: ReadonlyArray<Uint8Array | null>): void {
    this.#blocos.push(...recs);
    this.#avisa();
  }
  /** Preenche um buraco já contado no `length`: o bloco que a replicação alcançou. */
  fill(seq: number, rec: Uint8Array): void {
    this.#blocos[seq] = rec;
    this.#avisa();
  }
  #avisa(): void { for (const l of [...this.#ouvintes]) l(); }
  close(): Promise<void> { return Promise.resolve(); }
}

export type DmHarness = {
  readonly world: DmWorld;
  readonly view: ViewDb;
  readonly cores: Record<DmOrigin, CoreFalso>;
  readonly eventos: DmProjectedEvent[];
  readonly dir: string;
  hash(): string;
  texto(): string;
  close(): void;
};

export const DM_BUILD_A = 'dm-build-a';
export const DM_BUILD_B = 'dm-build-b';

export function tempDirDm(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dmproj-'));
}

export function harness(world: DmWorld = dmWorld(), dir = tempDirDm()): DmHarness {
  const view = openViewDb(path.join(dir, 'view.db'));
  const cores = { lo: new CoreFalso(world.lo.core.publicKey), hi: new CoreFalso(world.hi.core.publicKey) };
  const eventos: DmProjectedEvent[] = [];
  return {
    world, view, cores, eventos, dir,
    hash: () => dmDumpHash(view, world.conversationId).hash,
    texto: () => dmDumpText(view, world.conversationId),
    close: () => {
      view.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

export function projetor(h: DmHarness, opts: Partial<DmProjectorOptions> = {}): DmProjector {
  return new DmProjector(h.view, h.cores as unknown as DmCores, h.world.ctx, {
    foldBuildId: DM_BUILD_A,
    now: () => 1_700_000_000_000,
    onEvent: (evs) => h.eventos.push(...evs),
    ...opts,
  });
}

export type Gabarito = {
  readonly hash: string;
  readonly texto: string;
  readonly state: DmState;
  readonly ordem: readonly DmOrdRef[];
  readonly fotos: DmFotos;
};

/**
 * O oráculo: os dois logs, na ordem de §31.6, direto para as tabelas. Não passa pelo `DmProjector`: é a projeção contra a
 * qual toda ordem de chegada é comparada. Com `corte`, só do ponto de corte em diante (§31.19).
 */
export function referencia(world: DmWorld, lo: readonly Uint8Array[], hi: readonly Uint8Array[], corte?: DmCorte): Gabarito {
  const id = world.conversationId;
  const eu = { conversationId: id, conversationKey: world.conversationKey, loKey: world.lo.identity.publicKey, hiKey: world.hi.identity.publicKey };
  let state = corte === undefined ? world.state() : estadoDoCorte(corte, eu);
  const ordem = DM_ORIGINS.flatMap((origin): DmOrdRef[] => {
    const { length: de, lastAck } = state.sides[origin];
    let ack = lastAck;
    return acksOf((origin === 'lo' ? lo : hi).slice(de)).map((dito, i) => {
      ack = clampAck(dito, ack);
      return { origin, index: de + i, ordSum: ordSumOf(de + i, ack) };
    });
  }).sort(compareOrdKey);
  const view = openViewDb(':memory:');
  try {
    view.transaction(() => {
      if (corte !== undefined) {
        const fotos = fotosDoCorte(corte);
        for (const o of DM_ORIGINS) {
          const s = state.sides[o];
          if (s.length === 0) continue;
          view.prepare('INSERT INTO dm_participants(conversation_id, identity_key, display_name, avatar_color, avatar_rgb, core_key, avatar_image_id, avatar_image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(id, s.identityKey, s.displayName, s.avatarColor, s.avatarRgb ?? null, s.coreKey ?? null, fotos[o] === undefined ? null : s.avatarImageId, fotos[o] ?? null);
        }
      }
      for (const ref of ordem) {
        const res = dmFoldRecord(state, (ref.origin === 'lo' ? lo : hi)[ref.index]!, ref.origin, ref.index, world.ctx);
        for (const eff of res.effects) if (eff.t !== 'notify') applyDmEffect(view, id, eff);
        if (res.decision !== 'APPLIED') view.prepare('INSERT INTO dm_rejected_records(conversation_id, origin, idx, kind, reason) VALUES (?, ?, ?, ?, ?)').run(id, ref.origin, ref.index, res.kind ?? null, res.reason ?? 'E_MALFORMED');
        state = res.next;
      }
      for (const o of DM_ORIGINS) {
        const s = state.sides[o];
        if (s.length === 0) continue;
        view.prepare('INSERT INTO dm_participants(conversation_id, identity_key, display_name, avatar_color, length, invalid) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(conversation_id, identity_key) DO UPDATE SET length = excluded.length, invalid = excluded.invalid')
          .run(id, s.identityKey, s.displayName, s.avatarColor, s.length, s.invalid ? 1 : 0);
      }
    });
    const fotos = Object.fromEntries((view.prepare('SELECT identity_key, avatar_image FROM dm_participants WHERE avatar_image IS NOT NULL').all() as { identity_key: Buffer; avatar_image: Buffer }[])
      .map((l) => [l.identity_key.equals(eu.loKey) ? 'lo' : 'hi', l.avatar_image]));
    return { hash: dmDumpHash(view, id).hash, texto: dmDumpText(view, id), state, ordem, fotos };
  } finally { view.close(); }
}
