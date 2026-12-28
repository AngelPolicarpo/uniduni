// O que se escreve numa comunidade (§11, §15.4): cada coisa vai para a comunidade dela, e a resposta é na hora, já gravada ou
// guardada para quando der. Se vale ou não, quem diz é a regra, ao gravar (`l2/escrita`).
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { Posto, Recusado } from '../l2/escrita/index.ts';
import type { StagedAttachment } from '../l3/ipcRenderer/commands.ts';
import type { Comunidade } from './comunidade.ts';
import type { Comunidades } from './comunidades.ts';

export type OpcoesDasMensagens = {
  readonly comunidades: Pick<Comunidades, 'de'>;
  readonly manifest: Pick<ManifestDb, 'daFila'>;
  /** O arquivo que este núcleo guardou para o bilhete, se foi para esta comunidade. */
  anexo(communityId: string, ticketId: string): StagedAttachment | null;
};
export type Mensagem = {
  readonly communityId: string;
  readonly channelId: string;
  readonly content: string;
  readonly mentions?: readonly string[];
  readonly replyToId?: string;
  readonly threadId?: string;
  readonly attachment?: { readonly ticketId: string };
  readonly clientRef?: string;
};

const nao = (code: string): Recusado => ({ ok: false, code });

export class Mensagens {
  readonly #o: OpcoesDasMensagens;
  constructor(o: OpcoesDasMensagens) { this.#o = o; }

  #minha(communityId: string): Comunidade | Recusado {
    const c = this.#o.comunidades.de(communityId);
    if (c === undefined || c.estado === 'saindo') return nao('E_NOT_FOUND');
    // Quem não é mais de lá nunca vai poder gravar: guardar seria prometer o que não acontece.
    return c.estado === 'fora' ? nao('E_NOT_MEMBER') : c;
  }
  async poe(a: { readonly communityId: string; readonly clientRef?: string }, kind: string, payload: Readonly<Record<string, unknown>>): Promise<Posto | Recusado> {
    const c = this.#minha(a.communityId);
    return 'ok' in c ? c : c.escrita.poe(kind, payload, a.clientRef ?? null);
  }
  /** O anexo é descrito pelo que este núcleo gravou, e não pelo que a tela diz dele (§13.7 regra 1). */
  async manda(a: Mensagem): Promise<Posto | Recusado> {
    const { channelId, content, mentions = [], replyToId, threadId } = a;
    const x = a.attachment === undefined ? undefined : this.#o.anexo(a.communityId, a.attachment.ticketId);
    if (x === null) return nao('E_BLOB_NOT_STAGED');
    const r = await this.poe(a, 'message.send', {
      channelId, content, mentions,
      ...(replyToId === undefined ? {} : { replyToId }), ...(threadId === undefined ? {} : { threadId }),
      ...(x === undefined ? {} : { attachment: { blob: { blobsCoreKey: Buffer.from(x.blobsCoreKey, 'hex'), ...x.blobId }, name: x.name, sizeBytes: x.sizeBytes, kind: x.kind, hash: Buffer.from(x.hash, 'hex') } }),
    });
    if (r.ok) this.#o.comunidades.de(a.communityId)?.gente.parei(channelId);
    return r;
  }
  digita(communityId: string, channelId: string): { readonly ok: true } | Recusado {
    const c = this.#minha(communityId);
    if ('ok' in c) return c;
    c.gente.digito(channelId);
    return { ok: true };
  }

  // ── O que ficou esperando ─────────────────────────────────────────────────────────────

  /** A tela só tem o nome da ação: de que comunidade ela é, a fila diz. */
  #daFila(opId: string): Comunidade | undefined {
    const row = this.#o.manifest.daFila(opId);
    return row === null ? undefined : this.#o.comunidades.de(row.community_id);
  }
  repete(opId: string): { readonly ok: true; readonly state: 'queued' } | Recusado {
    return this.#daFila(opId)?.escrita.repete(opId) === true ? { ok: true, state: 'queued' } : nao('E_NOT_FOUND');
  }
  async desiste(opId: string): Promise<{ readonly ok: true } | Recusado> {
    return (await this.#daFila(opId)?.escrita.desiste(opId)) === true ? { ok: true } : nao('E_NOT_FOUND');
  }
}
