// O ponto salvo: o estado de uma comunidade logo depois de um corte, para continuar dali ao abrir o app.
//
// É cache, nunca verdade: outro código (`foldBuildId`) ou um blob que não se lê, e a ordem é interpretada do
// começo. As mensagens não vão no blob: já estão no `view.db`, no mesmo ponto, e são lidas de lá.
//
// O estado volta como era, inclusive a ordem em que cada mapa foi preenchido: um computador que reabriu e outro
// que não reabriu têm de decidir igual dali em diante.
import v8 from 'node:v8';

import type { ViewDb } from '../../l0/view/index.ts';
import { MapaPersistente, type DecisionState, type MessageMeta } from '../fold/index.ts';
import type { Estado, Ponto } from '../ordem/index.ts';

type EstadoGravado = Omit<Estado, 'ds'> & { readonly ds: Omit<DecisionState, 'messages' | 'rootOfThread' | 'lastAuthorSeq'> & { readonly lastAuthorSeq: [string, number][] } };

export function emBlob(e: Estado): Buffer {
  const { messages: _m, rootOfThread: _r, lastAuthorSeq, ...ds } = e.ds;
  return v8.serialize({ ...e, ds: { ...ds, lastAuthorSeq: [...lastAuthorSeq] } } satisfies EstadoGravado);
}
/** Sem as mensagens: ver `leMensagens`. */
export function deBlob(b: Buffer): Estado {
  const { ds, ...e } = v8.deserialize(b) as EstadoGravado;
  const lastAuthorSeq = new MapaPersistente<number>();
  for (const [k, n] of ds.lastAuthorSeq) lastAuthorSeq.set(k, n);
  return { ...e, ds: { ...ds, messages: new MapaPersistente(), rootOfThread: new MapaPersistente(), lastAuthorSeq } };
}

export function salvaPonto(view: ViewDb, communityId: string, p: Ponto, foldBuildId: string, agora: number): void {
  view.prepare('INSERT OR REPLACE INTO pontos(community_id, h, topo, n, rol, blob, fold_build_id, taken_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(communityId, p.h, p.topo, p.n, p.rol, emBlob(p.e), foldBuildId, agora);
}
export function lePonto(view: ViewDb, communityId: string, foldBuildId: string): Ponto | null {
  const r = view.prepare('SELECT h, topo, n, rol, blob, fold_build_id AS build FROM pontos WHERE community_id = ?').get(communityId) as
    | { h: number; topo: string; n: number; rol: Buffer; blob: Buffer; build: string }
    | undefined;
  if (r === undefined || r.build !== foldBuildId) return null;
  try {
    const e = deBlob(r.blob);
    return e.ds.communityId === communityId ? { h: r.h, topo: r.topo, n: r.n, rol: r.rol, e } : null;
  } catch { return null; }
}

/**
 * Põe em `s` o que o `fold` sabe das mensagens, lido do `view.db`, que tem de estar no mesmo ponto da ordem.
 * As chaves de pessoa e de canal se repetem em todas: uma cópia de cada na memória basta.
 */
export function leMensagens(view: ViewDb, communityId: string, s: DecisionState): void {
  const unica = new Map<string, string>();
  const uma = (x: string): string => { const u = unica.get(x); if (u !== undefined) return u; unica.set(x, x); return x; };
  const anexos = new Map<string, number>();
  for (const r of view.prepare('SELECT message_id AS id, size_bytes AS bytes FROM attachments WHERE community_id = ?').all(communityId) as { id: string; bytes: number }[]) anexos.set(r.id, r.bytes);
  const reacoes = new Map<string, Map<string, Set<string>>>();
  for (const r of view.prepare('SELECT message_id AS id, emoji, identity_key AS quem FROM reactions WHERE community_id = ? ORDER BY rowid').all(communityId) as { id: string; emoji: string; quem: Buffer }[]) {
    let da = reacoes.get(r.id);
    if (da === undefined) reacoes.set(r.id, (da = new Map()));
    let quem = da.get(r.emoji);
    if (quem === undefined) da.set(r.emoji, (quem = new Set()));
    quem.add(uma(r.quem.toString('hex')));
  }
  const linhas = view.prepare('SELECT id, channel_id AS canal, author_key AS autor, deleted_at AS apagada, pinned, thread_id AS fio, hidden_by_ban AS oculta, orphaned FROM messages WHERE community_id = ? ORDER BY rowid').all(communityId) as {
    id: string; canal: string; autor: Buffer; apagada: number | null; pinned: number; fio: string | null; oculta: number; orphaned: number;
  }[];
  for (const r of linhas) {
    const bytes = anexos.get(r.id);
    const meta: MessageMeta = {
      channelId: uma(r.canal),
      authorKey: uma(r.autor.toString('hex')),
      ...(r.apagada !== null ? { deletedAt: r.apagada } : {}),
      pinned: r.pinned === 1,
      ...(r.fio !== null ? { threadId: uma(r.fio) } : {}),
      hasAttachment: bytes !== undefined,
      attachmentBytes: bytes ?? 0,
      reactions: reacoes.get(r.id) ?? new Map<string, Set<string>>(),
      hiddenByBan: r.oculta === 1,
      orphaned: r.orphaned === 1,
    };
    s.messages.set(r.id, meta);
  }
  for (const r of view.prepare('SELECT id, root_message_id AS raiz FROM threads WHERE community_id = ?').all(communityId) as { id: string; raiz: string }[]) s.rootOfThread.set(r.id, r.raiz);
}
