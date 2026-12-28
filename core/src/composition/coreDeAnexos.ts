// §13.1 — em que core de anexos esta instalação escreve numa comunidade.
//
// Um core de anexos só serve enquanto o começo dele está aqui: os blocos têm posição, e quem baixou o bloco 0 não aceita
// outro bloco 0 na mesma chave. Por isso a chave é sorteada, e nunca sai da identidade: quem restaura o backup, ou usa a
// conta em outro computador, escreve em outra. Perdeu os blocos, a chave é outra. Os anexos antigos não dependem disto:
// cada um leva a chave do core em que foi escrito.
import crypto from 'node:crypto';

import sodium from 'sodium-native';

import type { ManifestDb } from '../l0/manifest/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import type { BlobsWriterMedido } from './ports.ts';
import { aeadOpenPacked, aeadSealPacked } from './segredos.ts';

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
  a.manifest.setMemberBlobsCore({ communityId: a.communityId, coreKey: publicKey, secretSeedEnc: aeadSealPacked(seed, a.dataKey) });
  // As faixas dos envios anteriores são do core que ficou para trás. A limpeza de §13.5 as apaga no core LOCAL da
  // comunidade, que agora é este: levaria blocos de anexos novos.
  a.manifest.raw.prepare('UPDATE local_blob_staging SET blob_ranges = NULL WHERE community_id = ?').run(a.communityId);
  return { publicKey, seed };
}

/** A chave com que esta pessoa se apresenta na comunidade: a que já tem, ou uma sorteada agora. */
export function chaveDeAnexos(a: Guarda): Buffer {
  const s = sementeDeAnexos(a) ?? novaSementeDeAnexos(a);
  s.seed.fill(0);
  return s.publicKey;
}

/** Abre o core em que esta instalação pode escrever: o guardado, se tem os blocos que a comunidade diz que ele tem, ou um novo. */
export async function abrirCoreDeAnexos(
  a: Guarda & { readonly view: ViewDb; readonly eu: Buffer; openWriter(seed: Buffer, escopo: string): Promise<BlobsWriterMedido> },
): Promise<BlobsWriterMedido> {
  const guardada = sementeDeAnexos(a);
  if (guardada !== null) {
    const writer = await a.openWriter(guardada.seed, a.communityId);
    guardada.seed.fill(0);
    if (temOsBlocos(a.view, a.communityId, a.eu, writer)) return writer;
    await writer.close().catch(() => {});
  }
  const nova = novaSementeDeAnexos(a);
  try {
    return await a.openWriter(nova.seed, a.communityId);
  } finally {
    nova.seed.fill(0);
  }
}

/**
 * Os anexos desta pessoa que a comunidade mostra neste core cabem nele, e nenhum ocupa o lugar de outro? Só contam os da
 * própria pessoa: a chave é pública, e outro membro pode citá-la com qualquer faixa.
 */
export function temOsBlocos(view: ViewDb, communityId: string, eu: Buffer, core: { readonly key: Buffer; readonly length: number }): boolean {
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

function chaveDa(seed: Buffer): Buffer {
  const publicKey = Buffer.alloc(sodium.crypto_sign_PUBLICKEYBYTES);
  const secretKey = Buffer.alloc(sodium.crypto_sign_SECRETKEYBYTES);
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
  secretKey.fill(0);
  return publicKey;
}
