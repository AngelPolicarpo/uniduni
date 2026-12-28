// A prova de que alguém gravou duas versões do mesmo registro.
//
// Cada registro é um Hypercore: a pessoa assina a árvore inteira a cada gravação. Duas assinaturas
// dela sobre começos diferentes do mesmo tamanho são prova que ninguém mais pode fabricar, e que
// qualquer um confere sem ter o registro. Função pura: a prova é julgada dentro do `passo`.
import b4a from 'b4a';
import c from 'compact-encoding';
import flat from 'flat-tree';
import crypto from 'hypercore-crypto';
import { MerkleTree } from 'hypercore/lib/merkle-tree.js';
import Verifier from 'hypercore/lib/verifier.js';
import { wire } from 'hypercore/lib/messages.js';

/** Mais que isto não é uma prova: cada lado leva só os nós da árvore, que crescem com log(n). */
const TETO = 16 * 1024;

/** O começo do registro, até `length`, com a assinatura que a pessoa deu para ele. */
export async function comeco(core: any, length: number): Promise<Buffer> {
  const p = await core.proof({ block: null, upgrade: { start: 0, length } });
  p.manifest = core.core.header.manifest;
  return c.encode(wire.data, { request: 0, ...p });
}

/** O resumo dos primeiros `length` registros, se a assinatura for mesmo de `writer`. */
export function leComeco(writer: Buffer, bytes: Buffer): { length: number; resumo: Buffer } | null {
  try {
    if (bytes.length > TETO) return null;
    const p = c.decode(wire.data, bytes) as any;
    if (p.upgrade === null || p.upgrade.start !== 0 || !(p.upgrade.length > 0) || p.block || p.hash || p.seek) return null;
    if (!p.manifest || !Verifier.isValidManifest(writer, p.manifest)) return null;
    const vazio = { fork: 0, roots: [], length: 0, signature: null, ancestors: 0, byteLength: 0, prologue: p.manifest.prologue ?? null, storage: null };
    const lote = MerkleTree.verifyFullyRemote(vazio, p) as any;
    if (!new Verifier(writer, p.manifest).verify(lote, lote.signature)) return null;
    const raizes: unknown[] = [];
    for (const i of flat.fullRoots(2 * p.upgrade.length)) {
      const no = lote.nodes.findLast((n: any) => n.index === i) ?? lote.roots.find((n: any) => n.index === i);
      if (no === undefined) return null;
      raizes.push(no);
    }
    return { length: p.upgrade.length, resumo: crypto.tree(raizes) };
  } catch { return null; }
}

/** writer (32) | tamanho do primeiro (4) | primeiro | segundo */
export function monta(writer: Buffer, a: Buffer, b: Buffer): Buffer {
  const n = Buffer.alloc(4);
  n.writeUInt32BE(a.length);
  // A mesma prova, venha de que lado vier, tem os mesmos bytes.
  const [x, y] = b4a.compare(a, b) <= 0 ? [a, b] : [b, a];
  n.writeUInt32BE(x.length);
  return Buffer.concat([writer, n, x, y]);
}

/** `length` = o primeiro tamanho em que as duas versões já são diferentes, segundo esta prova. */
export function leProva(bytes: Buffer): { writer: string; length: number; versoes: [string, string] } | null {
  if (bytes.length < 38 || bytes.length > 2 * TETO) return null;
  const writer = bytes.subarray(0, 32);
  const n = bytes.readUInt32BE(32);
  if (36 + n >= bytes.length) return null;
  const a = leComeco(writer, bytes.subarray(36, 36 + n));
  const b = leComeco(writer, bytes.subarray(36 + n));
  if (a === null || b === null || a.length !== b.length || a.resumo.equals(b.resumo)) return null;
  return { writer: writer.toString('hex'), length: a.length, versoes: [a.resumo.toString('hex'), b.resumo.toString('hex')] };
}

/** A metade da prova que leva à versão `resumo`, no formato em que o Hypercore a aceita. */
export function metade(bytes: Buffer, resumo: string): unknown | null {
  const n = bytes.readUInt32BE(32);
  for (const x of [bytes.subarray(36, 36 + n), bytes.subarray(36 + n)]) if (leComeco(bytes.subarray(0, 32), x)?.resumo.toString('hex') === resumo) return c.decode(wire.data, x);
  return null;
}
