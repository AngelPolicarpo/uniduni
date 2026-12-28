// O que se sabe de um arquivo pelo nome e pelo conteúdo, antes de guardar ou baixar qualquer coisa (§13.6, §8.6).
import path from 'node:path';
import sodium from 'sodium-native';

/** O maior número que um tamanho pode ter no fio. Não é um limite de produto: quem limita é o disco (§13.8). */
export const ATTACHMENT_MAX_BYTES = Number.MAX_SAFE_INTEGER;

// ─── Tipo pela extensão (§13.6) ───────────────────────────────────────────────────────────

export const BLOB_KIND = { image: 0, video: 1, audio: 2, document: 3, archive: 4, other: 5 } as const;
export type BlobKindNumber = (typeof BLOB_KIND)[keyof typeof BLOB_KIND];

const EXTENSOES: Readonly<Record<Exclude<keyof typeof BLOB_KIND, 'other'>, readonly string[]>> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'tiff', 'heic'],
  video: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v'],
  audio: ['mp3', 'wav', 'flac', 'ogg', 'opus', 'm4a', 'aac'],
  document: ['pdf', 'txt', 'md', 'csv', 'json', 'xml', 'odt', 'ods', 'odp', 'docx', 'xlsx', 'pptx', 'rtf'],
  archive: ['zip', 'tar', 'gz', 'bz2', 'xz', '7z', 'rar'],
};
const TIPO_DA_EXTENSAO: ReadonlyMap<string, BlobKindNumber> = new Map(
  (Object.keys(EXTENSOES) as (keyof typeof EXTENSOES)[]).flatMap((k) => EXTENSOES[k].map((e) => [e, BLOB_KIND[k]] as const)),
);
const PROGRAMAS = new Set(['exe', 'bat', 'cmd', 'com', 'scr', 'ps1', 'sh', 'msi', 'dll', 'app', 'pkg', 'dmg', 'deb', 'rpm', 'jar', 'vbs', 'js', 'wsf', 'lnk']);

export function extOf(nameOrPath: string): string {
  const base = path.basename(nameOrPath);
  const dot = base.lastIndexOf('.');
  return dot < 0 || dot === base.length - 1 ? '' : base.slice(dot + 1).toLowerCase();
}
export const kindFromExtension = (ext: string): BlobKindNumber => TIPO_DA_EXTENSAO.get(ext.toLowerCase().replace(/^\./, '')) ?? BLOB_KIND.other;
export const kindFromFilename = (nameOrPath: string): BlobKindNumber => kindFromExtension(extOf(nameOrPath));
export const isExecutableExtension = (extOrName: string): boolean => PROGRAMAS.has(extOf(extOrName) || extOrName.toLowerCase().replace(/^\./, ''));

/**
 * §13.6 — este arquivo pode ser entregue ao programa do sistema que abre o tipo dele? Programas nunca. O que decide é a
 * extensão de verdade, e não o tipo que quem mandou declarou: trocar a extensão é justamente o ataque.
 */
export function isRevealAllowed(kind: BlobKindNumber, extOrName: string): boolean {
  const ext = extOf(extOrName) || extOrName.replace(/^\./, '');
  return !isExecutableExtension(ext) && kind !== BLOB_KIND.other && TIPO_DA_EXTENSAO.has(ext);
}

/** §13.6 — o que a tela pode oferecer para este arquivo: abrir, ou só mostrar onde ele está. Vale antes do download. */
export type ModoDeRevelacao = 'open' | 'folder' | 'none';
export const modoDeRevelacao = (nameOrPath: string): ModoDeRevelacao => (isRevealAllowed(kindFromFilename(nameOrPath), nameOrPath) ? 'open' : 'folder');

// ─── O nome — recusa, não conserta (§8.6) ─────────────────────────────────────────────────

const NOME_RESERVADO = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

export function isValidAttachmentName(name: string): boolean {
  const bytes = Buffer.byteLength(name, 'utf8');
  if (bytes < 1 || bytes > 255) return false;
  if (/[/\\\0]/.test(name)) return false;
  for (const c of name) {
    const cp = c.codePointAt(0) ?? 0;
    if (cp < 0x20 || cp === 0x7f) return false;
  }
  return !NOME_RESERVADO.test(name) && !name.endsWith('.') && !name.endsWith(' ');
}

// ─── O resumo do conteúdo (§13.2) ─────────────────────────────────────────────────────────

const DOMINIO = Buffer.from('blob-hash/1', 'utf8');

/** O resumo, aos pedaços: o arquivo pode ser maior que a memória. */
export class ResumoDoArquivo {
  readonly #estado = Buffer.allocUnsafe(sodium.crypto_generichash_STATEBYTES);
  constructor() {
    sodium.crypto_generichash_init(this.#estado, null, 32);
    sodium.crypto_generichash_update(this.#estado, DOMINIO);
  }
  poe(parte: Buffer): void { sodium.crypto_generichash_update(this.#estado, parte); }
  fim(): Buffer {
    const out = Buffer.allocUnsafe(32);
    sodium.crypto_generichash_final(this.#estado, out);
    return out;
  }
}

export function hashForBlobContent(content: Buffer): Buffer {
  const r = new ResumoDoArquivo();
  r.poe(content);
  return r.fim();
}
