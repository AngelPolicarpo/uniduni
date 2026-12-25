// §13.1 (emenda de 2026-12-25) — qual core de anexos esta instalação escreve numa comunidade.
//
// Um core de anexos só serve enquanto o começo dele está aqui: os blocos têm posição, e quem
// baixou o bloco 0 não aceita outro bloco 0 na mesma chave. Reabrir a mesma chave num computador
// que perdeu os blocos — é o que derivar a semente da identidade fazia depois de restaurar o
// backup — produz anexos que os outros não conseguem baixar. Perdeu os blocos, a chave é outra.
// Os anexos antigos não dependem disto: cada um leva a chave do core em que foi escrito.

import crypto from 'node:crypto';

import sodium from 'sodium-native';

import type { ManifestDb } from '../l0/manifest/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import { aeadOpenPacked, aeadSealPacked, memberBlobsKeyPairFor } from './community.ts';
import type { BlobsWriterMedido } from './ports.ts';

type Guarda = { readonly manifest: ManifestDb; readonly dataKey: Buffer; readonly communityId: string };

/** A semente guardada em `member_blobs_core`; `null` se falta, não decifra ou não é a da chave. */
export function sementeDeAnexos(a: Guarda): { readonly publicKey: Buffer; readonly seed: Buffer } | null {
  const linha = a.manifest.getMemberBlobsCore(a.communityId);
  if (linha === null) return null;
  const seed = aeadOpenPacked(Buffer.from(linha.secretSeedEnc), a.dataKey);
  if (seed === null || seed.length !== 32) return null;
  const publicKey = chaveDa(seed);
  return publicKey.equals(Buffer.from(linha.coreKey)) ? { publicKey, seed } : null;
}

/** Sorteia uma semente nova e a guarda no lugar da que houver. */
export function novaSementeDeAnexos(a: Guarda): { readonly publicKey: Buffer; readonly seed: Buffer } {
  const seed = crypto.randomBytes(32);
  const publicKey = chaveDa(seed);
  guardar(a, publicKey, seed);
  // As faixas dos envios anteriores são do core que ficou para trás. A limpeza de §13.5 as apaga
  // no core LOCAL da comunidade, que agora é este: levaria blocos de anexos novos.
  a.manifest.raw.prepare('UPDATE local_blob_staging SET blob_ranges = NULL WHERE community_id = ?').run(a.communityId);
  return { publicKey, seed };
}

/**
 * Abre o core de anexos em que esta instalação pode escrever: o guardado, se tem os blocos que
 * o log diz que ele tem, ou um novo. `null` só sem identidade e sem semente guardada.
 */
export async function abrirCoreDeAnexos(
  a: Guarda & {
    readonly view: ViewDb;
    readonly identidade: { readonly publicKey: Buffer; readonly secretKey: Buffer } | null;
    /** O log ainda não está aqui: não há como saber o que já foi escrito num core derivado. */
    readonly logVazio: boolean;
    openWriter(seed: Buffer): Promise<BlobsWriterMedido>;
  },
): Promise<BlobsWriterMedido | null> {
  const guardada = sementeDeAnexos(a);
  let seed = guardada?.seed ?? null;
  // Sem semente legível, mas com o log aqui, ainda dá para reabrir o core em que a comunidade
  // nasceu — a não ser que a linha diga que ele já tinha sido trocado.
  if (seed === null && a.identidade !== null && !a.logVazio) {
    const nascimento = memberBlobsKeyPairFor(a.identidade, a.communityId);
    const linha = a.manifest.getMemberBlobsCore(a.communityId);
    if (linha === null || nascimento.publicKey.equals(Buffer.from(linha.coreKey))) seed = nascimento.seed;
  }
  if (seed !== null) {
    const writer = await a.openWriter(seed);
    const serve = a.identidade === null || temOsBlocos(a.view, a.communityId, a.identidade.publicKey, writer);
    if (serve && guardada === null) guardar(a, writer.key, seed);
    seed.fill(0);
    if (serve) return writer;
    await writer.close().catch(() => {});
  }
  if (a.identidade === null) return null;
  const nova = novaSementeDeAnexos(a);
  try {
    return await a.openWriter(nova.seed);
  } finally {
    nova.seed.fill(0);
  }
}

/**
 * Os anexos desta pessoa que o log mostra neste core cabem nele, e nenhum ocupa o lugar de outro?
 * Sobreposição é o rastro de um core que já recomeçou do zero (versões até a 1.8.0). Só contam os
 * anexos da própria pessoa: a chave é pública, e outro membro pode citá-la com qualquer faixa.
 */
function temOsBlocos(view: ViewDb, communityId: string, eu: Buffer, core: { readonly key: Buffer; readonly length: number }): boolean {
  const linhas = view
    .prepare('SELECT DISTINCT blob_id AS blobId, hash FROM attachments WHERE community_id = ? AND blobs_core_key = ? AND owner_key = ?')
    .all(communityId, core.key, eu) as Array<{ blobId: string }>;
  const faixas = linhas
    .map((l) => JSON.parse(l.blobId) as { blockOffset: number; blockLength: number })
    .sort((x, y) => x.blockOffset - y.blockOffset);
  let livre = 0;
  for (const f of faixas) {
    if (f.blockOffset < livre) return false;
    livre = f.blockOffset + f.blockLength;
  }
  return livre <= core.length;
}

function guardar(a: Guarda, coreKey: Buffer, seed: Buffer): void {
  a.manifest.setMemberBlobsCore({ communityId: a.communityId, coreKey, secretSeedEnc: aeadSealPacked(seed, a.dataKey) });
}

function chaveDa(seed: Buffer): Buffer {
  const publicKey = Buffer.alloc(sodium.crypto_sign_PUBLICKEYBYTES);
  const secretKey = Buffer.alloc(sodium.crypto_sign_SECRETKEYBYTES);
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
  secretKey.fill(0);
  return publicKey;
}
