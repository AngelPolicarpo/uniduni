import fs from 'node:fs';
import { erro, type CacheRow } from './guarda.ts';
import { extOf, ResumoDoArquivo } from './tipos.ts';

/** A colagem e a prévia usam as mesmas assinaturas. */
export function extensaoDaImagem(h: Buffer): string | null {
  const marca = h.toString('latin1', 0, 12);
  if (marca.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (marca.startsWith('\xff\xd8\xff')) return 'jpg';
  if (marca.startsWith('RIFF') && marca.slice(8) === 'WEBP') return 'webp';
  if (/^(GIF87a|GIF89a)/.test(marca)) return 'gif';
  if (/^ftypavi[fs]$/.test(marca.slice(4))) return 'avif';
  return null;
}

// A prévia só devolve mídia. A extensão sozinha jamais autoriza o conteúdo.
function tipoDaPrevia(nome: string, h: Buffer): string | null {
  const ext = extOf(nome);
  const imagem = extensaoDaImagem(h);
  if (imagem === 'jpg' && (ext === 'jpg' || ext === 'jpeg')) return 'image/jpeg';
  if (imagem === ext) return 'image/' + imagem;
  const marca = h.toString('latin1', 0, 12);
  if (ext === 'webm' && marca.startsWith('\x1a\x45\xdf\xa3')) return 'video/webm';
  if (['mp4', 'm4v', 'mov'].includes(ext) && marca.slice(4, 8) === 'ftyp') return 'video/mp4';
  return null;
}

type Origem = { name: string; hash: Buffer; sizeBytes: number; communityId: string };

// Vincula os pedaços seguintes ao mesmo arquivo já conferido, sem revelar o caminho.
export class Previas {
  readonly #verificados = new Map<string, string>();

  async ler(row: CacheRow | null, o: Origem, offset: number) {
    if (row?.state !== 'downloaded' || !row.path || o.communityId !== row.escopo) throw erro('E_NOT_DOWNLOADED', 'Arquivo indisponível');
    if (offset < 0 || offset >= o.sizeBytes || o.sizeBytes > 128 * 1024 * 1024) throw erro('E_VALIDATION', 'Tamanho inválido');
    const arquivo = await fs.promises.open(row.path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const info = async () => {
        const s = await arquivo.stat({ bigint: true });
        if (!s.isFile() || s.size !== BigInt(o.sizeBytes)) throw erro('E_BLOB_CORRUPT', 'Tamanho diferente');
        return [s.dev, s.ino, s.ctimeNs, s.mtimeNs, o.hash.toString('hex')].join('/');
      };
      const versao = await info();
      const cabecalho = Buffer.alloc(12);
      await arquivo.read(cabecalho, 0, 12, 0);
      const mime = tipoDaPrevia(o.name, cabecalho);
      if (!mime) throw erro('E_TYPE_NOT_OPENABLE', 'Formato sem prévia');
      if (this.#verificados.get(row.path) !== versao) {
        if (offset !== 0) throw erro('E_BLOB_CORRUPT', 'Arquivo alterado');
        const resumo = new ResumoDoArquivo();
        for await (const bloco of arquivo.createReadStream({ start: 0, end: o.sizeBytes - 1, autoClose: false })) resumo.poe(bloco as Buffer);
        if (!resumo.fim().equals(o.hash)) throw erro('E_BLOB_CORRUPT', 'Conteúdo diferente');
        if (this.#verificados.size >= 256) this.#verificados.delete(this.#verificados.keys().next().value!);
        this.#verificados.set(row.path, versao);
      }
      const parte = Buffer.alloc(Math.min(384 * 1024, o.sizeBytes - offset));
      const { bytesRead } = await arquivo.read(parte, 0, parte.length, offset);
      if (!bytesRead || await info() !== versao) throw erro('E_BLOB_CORRUPT', 'Arquivo alterado');
      return { mime, base64: parte.toString('base64', 0, bytesRead) };
    } finally { await arquivo.close(); }
  }
}
