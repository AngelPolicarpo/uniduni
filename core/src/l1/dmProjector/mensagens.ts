// As mensagens de uma conversa, do jeito que a regra as consulta (`DmMessages` do `dmFold`).
import type { ViewDb } from '../../l0/view/index.ts';
import type { DmMessageMeta, DmMessages, DmOrigin } from '../dmFold/index.ts';

/**
 * As do próprio banco. Quem as muda são os efeitos, gravados logo depois de cada registro: consultar entre um registro
 * e o seguinte é consultar a conversa até ali, inclusive quando o fim foi desfeito para algo entrar no meio.
 */
export class DmMessagesNoBanco implements DmMessages {
  readonly #view: ViewDb;
  readonly #id: string;
  readonly #lo: Buffer;
  #falha: { readonly erro: unknown } | null = null;

  constructor(view: ViewDb, conversationId: string, loKey: Buffer) { this.#view = view; this.#id = conversationId; this.#lo = loKey; }

  #le<T>(f: () => T): T {
    try { return f(); } catch (erro) { this.#falha ??= { erro }; throw erro; }
  }
  /** O `dmFold` engole o que lança (§31.7.1), e uma falha do disco viraria um registro ignorado para sempre: aqui ela volta. */
  confere(): void {
    const f = this.#falha;
    this.#falha = null;
    if (f !== null) throw f.erro;
  }

  get(id: string): DmMessageMeta | undefined {
    const l = this.#le(() => this.#view.prepare('SELECT author_key, deleted_at FROM dm_messages WHERE conversation_id = ? AND id = ?').get(this.#id, id)) as { author_key: Buffer; deleted_at: number | null } | undefined;
    if (l === undefined) return undefined;
    const reactions = (): DmMessageMeta['reactions'] => this.#reacoes(id);
    return { author: l.author_key, ...(l.deleted_at === null ? {} : { deletedAt: l.deleted_at }), get reactions() { return reactions(); } };
  }
  #reacoes(id: string): DmMessageMeta['reactions'] {
    const r = new Map<string, Set<DmOrigin>>();
    const linhas = this.#le(() => this.#view.prepare('SELECT emoji, identity_key FROM dm_reactions WHERE conversation_id = ? AND message_id = ?').all(this.#id, id)) as { emoji: string; identity_key: Buffer }[];
    for (const l of linhas) {
      const quem = r.get(l.emoji) ?? new Set<DmOrigin>();
      r.set(l.emoji, quem.add(this.#lo.equals(l.identity_key) ? 'lo' : 'hi'));
    }
    return r;
  }
  has(id: string): boolean {
    return this.#le(() => this.#view.prepare('SELECT 1 FROM dm_messages WHERE conversation_id = ? AND id = ?').get(this.#id, id)) !== undefined;
  }
  com(): DmMessages { return this; }
}

/** As de uma leitura feita à parte: um mapa só, que muda no lugar. O estado de antes não serve mais depois do seguinte. */
export class DmMessagesEmObra implements DmMessages {
  readonly #m = new Map<string, DmMessageMeta>();
  get(id: string): DmMessageMeta | undefined { return this.#m.get(id); }
  has(id: string): boolean { return this.#m.has(id); }
  com(id: string, meta: DmMessageMeta): DmMessages { this.#m.set(id, meta); return this; }
}
