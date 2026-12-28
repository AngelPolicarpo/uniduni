// Os pontos salvos de uma conversa (§31.12): o `DmState` sem as mensagens, que são as linhas do próprio banco.
import type { ViewDb } from '../../l0/view/index.ts';
import type { DmMessages, DmSideState, DmState } from '../dmFold/index.ts';

/** `topo`: até onde a conversa foi lida. `base`: até onde o diário deixa voltar. */
export type Papel = 'topo' | 'base';
export type Ponto = {
  /** Quantos registros dos dois lados foram lidos até ali. */
  readonly n: number;
  readonly estado: DmState;
  /** §10.6 — o código que o produziu. */
  readonly codigo: string;
};

type LadoSalvo = Omit<DmSideState, 'identityKey' | 'coreKey' | 'blobsCoreKey'> & { identityKey: string; coreKey?: string; blobsCoreKey?: string };
type EstadoSalvo = Omit<DmState, 'conversationKey' | 'sides' | 'messages'> & { conversationKey: string; sides: { lo: LadoSalvo; hi: LadoSalvo } };

const salvo = ({ identityKey, coreKey, blobsCoreKey, ...l }: DmSideState): LadoSalvo => ({
  ...l,
  identityKey: identityKey.toString('hex'),
  ...(coreKey === undefined ? {} : { coreKey: coreKey.toString('hex') }),
  ...(blobsCoreKey === undefined ? {} : { blobsCoreKey: blobsCoreKey.toString('hex') }),
});
const lido = ({ identityKey, coreKey, blobsCoreKey, ...l }: LadoSalvo): DmSideState => ({
  ...l,
  identityKey: Buffer.from(identityKey, 'hex'),
  ...(coreKey === undefined ? {} : { coreKey: Buffer.from(coreKey, 'hex') }),
  ...(blobsCoreKey === undefined ? {} : { blobsCoreKey: Buffer.from(blobsCoreKey, 'hex') }),
});

export function salvaPonto(view: ViewDb, conversationId: string, papel: Papel, { n, estado, codigo }: Ponto): void {
  const { conversationKey, sides, messages: _noBanco, ...resto } = estado;
  const s: EstadoSalvo = { ...resto, conversationKey: conversationKey.toString('hex'), sides: { lo: salvo(sides.lo), hi: salvo(sides.hi) } };
  view.prepare('INSERT OR REPLACE INTO dm_pontos(conversation_id, papel, n, estado, fold_build_id) VALUES (?, ?, ?, ?, ?)')
    .run(conversationId, papel, n, JSON.stringify(s), codigo);
}

/** `null` quando não há, ou quando não dá para ler. */
export function lePonto(view: ViewDb, conversationId: string, papel: Papel, messages: DmMessages): Ponto | null {
  const l = view.prepare('SELECT n, estado, fold_build_id FROM dm_pontos WHERE conversation_id = ? AND papel = ?').get(conversationId, papel) as { n: number; estado: string; fold_build_id: string } | undefined;
  if (l === undefined) return null;
  try {
    const { conversationKey, sides, ...resto } = JSON.parse(l.estado) as EstadoSalvo;
    if (resto.conversationId !== conversationId) return null;
    return { n: l.n, codigo: l.fold_build_id, estado: { ...resto, conversationKey: Buffer.from(conversationKey, 'hex'), sides: { lo: lido(sides.lo), hi: lido(sides.hi) }, messages } };
  } catch { return null; }
}
