// O interpretador da comunidade sem host: função pura de (estado, registro na ordem comum).
//
// Embrulha o `foldRecord` real. O que ele acrescenta é só o que o host fazia fora do `fold`:
// carimbar a hora, ligar cada registro ao seu autor, admitir e retirar escritores, escolher
// guardiões.
import sodium from 'sodium-native';
import { DIA, JANELA_DIAS, REGRA_PADRAO, proximaTroca, type Candidato, type Regra } from './guardioes.ts';
import { MapaPersistente } from './mapa.ts';
import {
  KINDS, decodeEnvelope, decodeOp, emptyState, encodeHostRecord, foldRecord,
  type Decision, type DecisionState,
} from './regras.ts';

export const TAG = { op: 1, entrada: 2, hora: 3 } as const;
const ZERO64 = Buffer.alloc(64);

export type Pessoa = {
  readonly identidade: string;
  /** Dias (pela hora oficial) em que apareceu, em ordem crescente. */
  readonly dias: readonly number[];
  readonly visto: number;
  readonly escreveu: boolean;
  readonly guardiaoDesde: number | null;
  /** Só guardião: a última hora que ele declarou. */
  readonly hora: number | null;
};

export type Estado = {
  readonly ds: DecisionState;
  /** Quantos registros o `fold` já viu: o `seq` do próximo. */
  readonly seq: number;
  readonly escritores: ReadonlyMap<string, Pessoa>;
  readonly escritorDe: ReadonlyMap<string, string>;
  readonly criador: string | null;
  /** Hora oficial: a mediana do que os guardiões declararam. Nunca anda para trás. */
  readonly hora: number;
  readonly revisado: number;
  /** Guardiões retirados da comunidade que ainda não podem sair do Autobase: seriam os últimos. */
  readonly aRetirar: readonly string[];
};

export type Efeito =
  | { readonly t: 'entra'; readonly writer: string; readonly guardiao: boolean }
  | { readonly t: 'sai'; readonly writer: string };

export type Desfecho = {
  readonly estado: Estado;
  readonly efeitos: readonly Efeito[];
  /** `null` = o registro não era uma op (hora) ou foi ignorado antes do `fold`. */
  readonly decisao: Decision | null;
  readonly motivo: string | null;
};

export function inicial(chave: Buffer, rapido = false): Estado {
  const ds = emptyState(chave);
  if (rapido) {
    ds.messages = new MapaPersistente() as never;
    ds.rootOfThread = new MapaPersistente() as never;
    ds.lastAuthorSeq = new MapaPersistente() as never;
  }
  return { ds, seq: 0, escritores: new Map(), escritorDe: new Map(), criador: null, hora: 0, revisado: 0, aRetirar: [] };
}

/** O que o candidato assina para ligar o registro dele à identidade dele. */
export function vinculo(chave: Uint8Array, writer: Uint8Array): Buffer {
  const d = Buffer.alloc(32);
  sodium.crypto_generichash_batch(d, [Buffer.from('writer/1', 'utf8'), Buffer.from(chave), Buffer.from(writer)]);
  return d;
}

/** Mediana inferior: com relógios errados em minoria, o valor continua entre relógios certos. */
function mediana(v: number[]): number {
  v.sort((a, b) => a - b);
  return v[(v.length - 1) >> 1] ?? 0;
}

const SAIDA: ReadonlySet<number> = new Set([KINDS['mod.kick'], KINDS['mod.ban'], KINDS['member.leave']]);
const REVISAO_MS = 60 * 60 * 1000;

export function passo(e: Estado, writer: string, valor: Buffer, regra: Regra = REGRA_PADRAO): Desfecho {
  const nada = (motivo: string): Desfecho => ({ estado: e, efeitos: [], decisao: null, motivo });
  const tag = valor[0];
  if (tag === TAG.hora) {
    if (valor.length !== 9 || !e.escritores.has(writer)) return nada('hora inválida');
    const { estado, efeitos } = revisa(aparece(e, writer, valor.readDoubleBE(1)), regra, e.escritores.get(writer)?.escreveu === false);
    return { estado, efeitos, decisao: null, motivo: null };
  }
  if (tag !== TAG.op && tag !== TAG.entrada) return nada('registro desconhecido');

  const entrada = tag === TAG.entrada;
  const env = valor.subarray(entrada ? 97 : 1);
  const envelope = decodeEnvelope(env);
  const op = envelope === null ? null : decodeOp(envelope.op);
  if (op === null) return nada('envelope ilegível');
  const autor = op.author.toString('hex');
  const novo = entrada ? valor.subarray(1, 33).toString('hex') : null;

  if (entrada) {
    // Quem entra ainda não escreve: um membro grava o pedido por ele. A assinatura prova que o
    // registro é mesmo de quem pede, e o convite é conferido pelo `fold` (R-9).
    if (op.kind !== KINDS['member.join'] || e.seq === 0) return nada('entrada sem member.join');
    const sig = Buffer.from(valor.subarray(33, 97));
    const v = vinculo(e.ds.communityKey, valor.subarray(1, 33));
    if (!sodium.crypto_sign_verify_detached(sig, v, op.author)) return nada('vínculo falso');
    const dono = e.escritores.get(novo!);
    if (dono !== undefined && dono.identidade !== autor) return nada('registro de outra pessoa');
  } else if (e.seq > 0) {
    // Cada um só grava o que é seu. Sem isto, um membro repassaria a mensagem 5 de alguém antes
    // da 4, e a 4 seria recusada como repetida.
    if (e.escritores.get(writer)?.identidade !== autor) return nada('op de outra pessoa');
  } else if (op.kind !== KINDS['community.create'] || writer !== e.ds.communityKey.toString('hex')) {
    return nada('gênese fora de lugar');
  }

  let s = e;
  if (e.seq === 0) {
    const p: Pessoa = { identidade: autor, dias: [], visto: 0, escreveu: true, guardiaoDesde: 0, hora: null };
    s = { ...e, criador: autor, escritores: new Map([[writer, p]]), escritorDe: new Map([[autor, writer]]) };
  }
  const estreia = s.escritores.get(writer)?.escreveu === false;
  s = aparece(s, writer, entrada ? null : op.ts);
  const rec = encodeHostRecord({ envelope: env, hostTs: s.hora, flags: 0, hostSig: ZERO64 });
  const r = foldRecord(s.ds, rec, s.seq);
  s = { ...s, ds: r.next, seq: s.seq + 1 };
  const efeitos: Efeito[] = [];
  const retirados: string[] = [];

  const antigo = s.escritorDe.get(autor);
  if (r.decision === 'APPLIED' && entrada && antigo !== novo) {
    const escritores = new Map(s.escritores);
    const escritorDe = new Map(s.escritorDe);
    // A mesma pessoa em outro computador: o registro anterior dela deixa de valer.
    if (antigo !== undefined) { retirados.push(antigo); escritores.delete(antigo); }
    escritores.set(novo!, { identidade: autor, dias: [Math.floor(s.hora / DIA)], visto: s.hora, escreveu: false, guardiaoDesde: null, hora: null });
    escritorDe.set(autor, novo!);
    efeitos.push({ t: 'entra', writer: novo!, guardiao: false });
    s = { ...s, escritores, escritorDe };
  } else if (r.decision === 'APPLIED' && SAIDA.has(op.kind)) {
    const escritores = new Map(s.escritores);
    const escritorDe = new Map(s.escritorDe);
    for (const [w, p] of s.escritores) {
      if (s.ds.members.get(p.identidade)?.state === 'active') continue;
      escritores.delete(w);
      escritorDe.delete(p.identidade);
      retirados.push(w);
    }
    s = { ...s, escritores, escritorDe };
  }
  if (retirados.length > 0) {
    const guardava = new Set(retirados.filter((w) => (e.escritores.get(w)?.guardiaoDesde ?? null) !== null));
    for (const w of retirados) if (!guardava.has(w)) efeitos.push({ t: 'sai', writer: w });
    s = { ...s, aRetirar: [...s.aRetirar, ...guardava] };
  }
  const rev = revisa(s, regra, estreia || efeitos.length > 0 || retirados.length > 0);
  return { estado: rev.estado, efeitos: [...efeitos, ...rev.efeitos], decisao: r.decision, motivo: r.reason ?? null };
}

/** Marca a presença de quem escreveu e, se for guardião, acerta a hora oficial. */
function aparece(e: Estado, writer: string, declarada: number | null): Estado {
  const p = e.escritores.get(writer);
  if (p === undefined) return e;
  const escritores = new Map(e.escritores);
  let hora = e.hora;
  let nova = p;
  if (p.guardiaoDesde !== null && declarada !== null && Number.isFinite(declarada) && declarada > (p.hora ?? 0)) {
    nova = { ...p, hora: declarada };
    escritores.set(writer, nova);
    const horas: number[] = [];
    // Quem ainda não declarou conta com a hora atual: um relógio errado nunca decide sozinho.
    for (const g of escritores.values()) if (g.guardiaoDesde !== null) horas.push(g.hora ?? e.hora);
    hora = Math.max(e.hora, mediana(horas));
  }
  const dia = Math.floor(hora / DIA);
  const dias = p.dias.at(-1) === dia ? p.dias : [...p.dias.filter((d) => d > dia - JANELA_DIAS && d < dia), dia];
  escritores.set(writer, { ...nova, dias, visto: hora, escreveu: true });
  return { ...e, escritores, hora };
}

/** O próximo passo da lista de guardiões, se couber. No máximo um por hora oficial. */
function revisa(e: Estado, regra: Regra, forca: boolean): { estado: Estado; efeitos: Efeito[] } {
  const efeitos: Efeito[] = [];
  let s = e;
  const pendente = [...s.escritores.values()].some((p) => p.guardiaoDesde !== null && p.hora === null);
  if (e.seq >= 6 && (forca || pendente || s.aRetirar.length > 0 || s.revisado === 0 || s.hora - s.revisado >= REVISAO_MS)) {
    const hoje = Math.floor(s.hora / DIA);
    const cands: Candidato[] = [];
    for (const [writer, p] of s.escritores) {
      cands.push({
        writer, visto: p.visto, escreveu: p.escreveu, criador: p.identidade === s.criador,
        dias: p.dias.filter((d) => d > hoje - JANELA_DIAS).length,
        guardiao: p.guardiaoDesde !== null, assumiu: p.guardiaoDesde !== null && p.hora !== null,
      });
    }
    let t = proximaTroca(cands, s.hora, regra);
    if (s.aRetirar.length > 0 && !cands.some((c) => c.guardiao)) {
      // Todos os guardiões foram retirados: alguém que já escreveu assume na hora.
      const c = cands.filter((x) => x.escreveu).sort((a, b) => Number(b.criador) - Number(a.criador) || b.visto - a.visto || (a.writer < b.writer ? -1 : 1))[0];
      t = { entram: c === undefined ? [] : [c.writer], saem: [] };
    }
    const escritores = new Map(s.escritores);
    for (const w of t.entram) {
      escritores.set(w, { ...escritores.get(w)!, guardiaoDesde: s.hora, hora: null });
      efeitos.push({ t: 'entra', writer: w, guardiao: true });
    }
    for (const w of t.saem) {
      escritores.set(w, { ...escritores.get(w)!, guardiaoDesde: null, hora: null });
      // Deixar de ser guardião não tira o direito de escrever.
      efeitos.push({ t: 'entra', writer: w, guardiao: false });
    }
    s = { ...s, escritores, revisado: s.hora };
  }
  // Quem foi retirado da comunidade já não é ouvido; do Autobase, só sai se sobrar guardião.
  if (s.aRetirar.length > 0 && [...s.escritores.values()].some((p) => p.guardiaoDesde !== null)) {
    for (const w of s.aRetirar) efeitos.push({ t: 'sai', writer: w });
    s = { ...s, aRetirar: [] };
  }
  return { estado: s, efeitos };
}
