// §31.19 regra 2 (emenda de 2026-11-28, B78) — o ponto de corte de uma conversa esquecida.
//
// `dm.forget` limpa os blocos dos dois cores (§31.19), e a regra 1 diz que nada abaixo das
// marcas `forgotten_*_length` volta a ser projetado. Retomar a conversa (§31.2 regra 4) exige,
// então, que a interpretação recomece **nas marcas**, e não no índice 0: reinterpretar do zero
// precisaria dos blocos apagados — que voltariam ao disco, se o par ainda os tiver, ou
// travariam o projetor para sempre no primeiro buraco, se não tiver.
//
// O corte é o que o `dmFold` precisa para continuar dali: a parte **escalar** do `DmState`
// (§31.7.2) no momento do esquecimento, com o comprimento de cada lado levado à marca. Não
// leva `messages` — as mensagens esquecidas são exatamente o que não pode sobreviver —, nem
// `tsWindow`, que recomeça vazia na marca (um `ack` que aponte para trás dela não tem `ts`
// conhecido e não marca `clockSkewed`, como já acontece com `ack` mentiroso, §31.6).
//
// Uma referência a mensagem esquecida (resposta, reação, edição) é, a partir daqui, referência
// a mensagem que esta instalação não conhece: o desfecho é o de qualquer alvo inexistente.

import { emptyDmState, type DmOrigin, type DmState } from '../dmFold/index.ts';

export const DM_CORTE_VERSAO = 1;

type LadoDoCorte = {
  readonly length: number;
  readonly lastAuthorSeq: number;
  readonly lastAck: number;
  readonly lastTs: number;
  readonly invalid: boolean;
  readonly coreKey: string | null;
  readonly displayName: string;
  readonly avatarColor: number;
  /** §31.7.5 (emenda de 2026-12-08). Opcionais: corte gravado antes da emenda não os tem. */
  readonly avatarRgb?: number;
  readonly avatarImageId?: string;
  /** Os bytes da foto, em base64: o registro que a trouxe está entre os apagados, e não volta. */
  readonly foto?: string;
  readonly blobsCoreKey: string | null;
};

export type DmCorte = {
  readonly v: typeof DM_CORTE_VERSAO;
  readonly interpretedOrdSum: number;
  readonly dmVersionSeen: number;
  readonly partialInterpretation: boolean;
  readonly unknownKinds: readonly number[];
  readonly unknownVersions: readonly number[];
  readonly sides: Readonly<Record<DmOrigin, LadoDoCorte>>;
};

export type DmFotos = Readonly<Partial<Record<DmOrigin, Buffer>>>;

/** O que identifica a conversa — não vai no corte, porque é derivado (§31.2). */
export type DmIdentidadeDaConversa = {
  readonly conversationId: string;
  readonly conversationKey: Buffer;
  readonly loKey: Buffer;
  readonly hiKey: Buffer;
};

/**
 * O corte de `state` nas marcas. O comprimento de cada lado é a **marca** (o `core.length` no
 * esquecimento), não o que já tinha sido interpretado: um bloco que ainda não tinha replicado
 * quando a pessoa esqueceu está abaixo da marca, e é esquecido como os outros.
 */
export function corteDoEstado(state: DmState, marcas: Readonly<Record<DmOrigin, number>>, fotos: DmFotos = {}): DmCorte {
  const lado = (o: DmOrigin): LadoDoCorte => {
    const s = state.sides[o];
    return {
      length: Math.max(s.length, marcas[o]),
      lastAuthorSeq: s.lastAuthorSeq,
      lastAck: s.lastAck,
      lastTs: s.lastTs,
      invalid: s.invalid,
      coreKey: s.coreKey?.toString('hex') ?? null,
      displayName: s.displayName,
      avatarColor: s.avatarColor,
      ...(s.avatarRgb !== undefined ? { avatarRgb: s.avatarRgb } : {}),
      ...(s.avatarImageId !== undefined ? { avatarImageId: s.avatarImageId } : {}),
      ...(s.avatarImageId !== undefined && fotos[o] !== undefined ? { foto: fotos[o].toString('base64') } : {}),
      blobsCoreKey: s.blobsCoreKey?.toString('hex') ?? null,
    };
  };
  return {
    v: DM_CORTE_VERSAO,
    interpretedOrdSum: state.interpretedOrdSum,
    dmVersionSeen: state.dmVersionSeen,
    partialInterpretation: state.partialInterpretation,
    unknownKinds: [...state.unknownKinds],
    unknownVersions: [...state.unknownVersions],
    sides: { lo: lado('lo'), hi: lado('hi') },
  };
}

/** O `DmState` de onde a interpretação recomeça: o corte, sem mensagem nenhuma. */
export function estadoDoCorte(corte: DmCorte, id: DmIdentidadeDaConversa): DmState {
  const s = emptyDmState(id.conversationKey, id.loKey, id.hiKey, id.conversationId);
  for (const o of ['lo', 'hi'] as const) {
    const c = corte.sides[o];
    const lado = s.sides[o];
    lado.length = c.length;
    lado.lastAuthorSeq = c.lastAuthorSeq;
    lado.lastAck = c.lastAck;
    lado.lastTs = c.lastTs;
    lado.invalid = c.invalid;
    lado.displayName = c.displayName;
    lado.avatarColor = c.avatarColor;
    if (c.avatarRgb !== undefined) lado.avatarRgb = c.avatarRgb;
    if (c.avatarImageId !== undefined) lado.avatarImageId = c.avatarImageId;
    if (c.coreKey !== null) lado.coreKey = Buffer.from(c.coreKey, 'hex');
    if (c.blobsCoreKey !== null) lado.blobsCoreKey = Buffer.from(c.blobsCoreKey, 'hex');
    lado.tsWindow = [];
    lado.tsWindowBase = c.length;
  }
  s.interpretedOrdSum = corte.interpretedOrdSum;
  s.dmVersionSeen = corte.dmVersionSeen;
  s.partialInterpretation = corte.partialInterpretation;
  s.unknownKinds = [...corte.unknownKinds];
  s.unknownVersions = [...corte.unknownVersions];
  return s;
}

/** A foto de cada lado, que não faz parte do estado: só a tabela a tem. */
export function fotosDoCorte(corte: DmCorte): DmFotos {
  const { lo, hi } = corte.sides;
  return {
    ...(lo.foto === undefined ? {} : { lo: Buffer.from(lo.foto, 'base64') }),
    ...(hi.foto === undefined ? {} : { hi: Buffer.from(hi.foto, 'base64') }),
  };
}

export function serializarCorte(corte: DmCorte): string {
  return JSON.stringify(corte);
}

const inteiro = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const hexOuNulo = (v: unknown): v is string | null => v === null || (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v));

/**
 * O corte gravado, ou `null` quando não há corte ou ele não tem a forma desta versão. `null`
 * não é recomeçar do zero por descuido: quem monta o projetor só o pede para uma conversa que
 * foi esquecida, e um corte ilegível é tratado como ausente — a interpretação parte do índice
 * 0, que é o comportamento de antes desta emenda, e o que falta aparece como bloco ausente.
 */
export function lerCorte(texto: string | null | undefined): DmCorte | null {
  if (texto === null || texto === undefined) return null;
  let bruto: unknown;
  try {
    bruto = JSON.parse(texto);
  } catch {
    return null;
  }
  const c = bruto as Record<string, unknown> | null;
  if (c === null || typeof c !== 'object' || c['v'] !== DM_CORTE_VERSAO) return null;
  if (!inteiro(c['interpretedOrdSum']) || !inteiro(c['dmVersionSeen'])) return null;
  if (typeof c['partialInterpretation'] !== 'boolean') return null;
  if (!Array.isArray(c['unknownKinds']) || !c['unknownKinds'].every(inteiro)) return null;
  if (!Array.isArray(c['unknownVersions']) || !c['unknownVersions'].every(inteiro)) return null;
  const lados = c['sides'] as Record<string, unknown> | null;
  if (lados === null || typeof lados !== 'object') return null;
  for (const o of ['lo', 'hi']) {
    const l = lados[o] as Record<string, unknown> | null;
    if (l === null || typeof l !== 'object') return null;
    if (!inteiro(l['length']) || l['length'] < 0) return null;
    if (!inteiro(l['lastAuthorSeq']) || !inteiro(l['lastAck']) || !inteiro(l['lastTs'])) return null;
    if (typeof l['invalid'] !== 'boolean' || typeof l['displayName'] !== 'string') return null;
    if (!inteiro(l['avatarColor'])) return null;
    if (l['avatarRgb'] !== undefined && !inteiro(l['avatarRgb'])) return null;
    if (l['avatarImageId'] !== undefined && !(typeof l['avatarImageId'] === 'string' && /^[0-9a-f]{64}$/.test(l['avatarImageId']))) return null;
    if (l['foto'] !== undefined && typeof l['foto'] !== 'string') return null;
    if (!hexOuNulo(l['coreKey']) || !hexOuNulo(l['blobsCoreKey'])) return null;
  }
  return bruto as DmCorte;
}
