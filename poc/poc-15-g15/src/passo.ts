// O interpretador da comunidade sem host: função pura de (estado, registro na ordem comum).
//
// Embrulha o `foldRecord` real. O que ele acrescenta é só o que o host fazia fora do `fold`:
// carimbar a hora, ligar cada registro ao seu autor, admitir e retirar escritores, escolher
// guardiões.
import sodium from 'sodium-native';
import { DIA, JANELA_DIAS, REGRA_PADRAO, confiaveis, maioria, proximaTroca, type Candidato, type Regra } from './guardioes.ts';
import { leProva } from './prova.ts';
import { MapaPersistente } from './mapa.ts';
import {
  KINDS, decodeEnvelope, decodeOp, emptyState, encodeHostRecord, foldRecord, permissionNumber,
  type Decision, type DecisionState,
} from './regras.ts';

export const TAG = { op: 1, entrada: 2, hora: 3, prova: 4, troca: 5, recomeco: 6 } as const;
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
  /** A hora mais nova que a pessoa declarou, no próprio relógio. */
  readonly disse: number;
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
  /** Em que posição cada pessoa entrou: os primeiros contam como confiáveis. */
  readonly chegada: ReadonlyMap<string, number>;
  /** Registros que não valem mais. Nunca voltam: um pedido antigo repetido não serve. */
  readonly aposentados: ReadonlyMap<string, Aposentado>;
  /** As últimas listas de guardiões. Dois lados que se dividiram têm em comum as de antes. */
  readonly epocas: readonly Epoca[];
};

export type Aposentado = { readonly identidade: string; readonly motivo: 'saiu' | 'trocado' | 'isolado' };
/** `lista`: identidades, na ordem que desempata (quem criou, depois quem entrou antes). */
export type Epoca = { readonly id: string; readonly n: number; readonly lista: readonly string[] };
const EPOCAS = 32;

export type Efeito =
  | { readonly t: 'entra'; readonly writer: string; readonly guardiao: boolean }
  | { readonly t: 'sai'; readonly writer: string }
  | { readonly t: 'recomeca'; readonly lista: readonly string[]; readonly sistema: string; readonly ate: number };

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
  return { ds, seq: 0, escritores: new Map(), escritorDe: new Map(), criador: null, hora: 0, revisado: 0, aRetirar: [], chegada: new Map(), aposentados: new Map(), epocas: [] };
}

/** O que o candidato assina para ligar o registro dele à identidade dele. */
export function vinculo(chave: Uint8Array, writer: Uint8Array): Buffer {
  const d = Buffer.alloc(32);
  sodium.crypto_generichash_batch(d, [Buffer.from('writer/1', 'utf8'), Buffer.from(chave), Buffer.from(writer)]);
  return d;
}

const resumoDe = (...v: (string | Uint8Array)[]): Buffer => {
  const d = Buffer.alloc(32);
  sodium.crypto_generichash_batch(d, v.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))));
  return d;
};

/**
 * "Este registro meu passa a valer no lugar daquele." Diz qual sai: um pedido antigo, repetido por
 * outra pessoa, não troca o registro atual.
 */
export const pedidoDeTroca = (chave: Uint8Array, novo: Uint8Array, antigo: Uint8Array): Buffer => resumoDe('troca/1', chave, novo, antigo);

/** troca (1) | novo (32) | antigo (32) | identidade (32) | assinatura (64) */
const TROCA = 161;

export type Recomeco = {
  readonly sistema: Buffer; readonly ate: number; readonly guardas: readonly Buffer[]; readonly lista: readonly Buffer[];
  /** Identidades que quem assina não vê há mais que o prazo. */
  readonly fora: readonly Buffer[];
};
/** O que cada um assina ao apoiar um recomeço: de onde, quem eram os guardiões, quem passam a ser e quem sumiu. */
export function corpoDoRecomeco(r: Recomeco): Buffer {
  const n = Buffer.alloc(7);
  n.writeUInt32BE(r.ate);
  n[4] = r.guardas.length;
  n[5] = r.lista.length;
  n[6] = r.fora.length;
  return Buffer.concat([r.sistema, n, ...r.guardas, ...r.lista, ...r.fora]);
}
export const idDoRecomeco = (corpo: Uint8Array, rodada: Uint8Array): string => resumoDe('recomeco-id/1', rodada, corpo).toString('hex');
/** `rodada`: hora (8) | identidade de quem propôs (32). Duas propostas nunca têm a mesma. */
export const RODADA = 40;
export const pedidoDeRecomeco = (chave: Uint8Array, corpo: Uint8Array, rodada: Uint8Array): Buffer => resumoDe('recomeco/1', chave, rodada, corpo);
/** recomeço (1) | veredito (1) | corpo | rodada (40) | (identidade (32) | assinatura (64))… */
export function leRecomeco(valor: Buffer): (Recomeco & { corpo: Buffer; rodada: Buffer; apoios: { identidade: Buffer; sig: Buffer }[] }) | null {
  const INICIO = 41;
  if (valor.length < INICIO) return null;
  const [g, l, f] = [valor[38]!, valor[39]!, valor[40]!];
  const corpo = INICIO + 32 * (g + l + f);
  const fim = corpo + RODADA;
  if (g === 0 || l === 0 || valor.length <= fim || (valor.length - fim) % 96 !== 0) return null;
  const partes = (de: number, n: number): Buffer[] => Array.from({ length: n }, (_, i) => valor.subarray(INICIO + 32 * (de + i), INICIO + 32 * (de + i + 1)));
  const apoios = [];
  for (let i = fim; i < valor.length; i += 96) apoios.push({ identidade: valor.subarray(i, i + 32), sig: valor.subarray(i + 32, i + 96) });
  return {
    sistema: valor.subarray(2, 34), ate: valor.readUInt32BE(34), corpo: valor.subarray(2, corpo), rodada: valor.subarray(corpo, fim), apoios,
    guardas: partes(0, g), lista: partes(g, l), fora: partes(g + l, f),
  };
}
/** Quem julga se o Autobase aceita o recomeço é o `apply`; o resultado vai junto para a ordem. */
export const VEREDITO = { recusado: 0, vale: 1, valendo: 2 } as const;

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
    const s = aparece(e, writer, valor.readDoubleBE(1));
    const { estado, efeitos } = revisa(s, regra, reapareceu(e, s, writer, regra));
    return { estado, efeitos, decisao: null, motivo: null };
  }
  if (tag === TAG.prova) return isola(e, valor, regra);
  if (tag === TAG.troca) return troca(e, valor, regra);
  if (tag === TAG.recomeco) return recomeca(e, valor);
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
    // Quem saiu pode voltar com o registro que tinha; o trocado e o isolado não voltam.
    if ((e.aposentados.get(novo!)?.motivo ?? 'saiu') !== 'saiu') return nada('registro que já não vale');
  } else if (e.seq > 0) {
    // Cada um só grava o que é seu. Sem isto, um membro repassaria a mensagem 5 de alguém antes
    // da 4, e a 4 seria recusada como repetida.
    if (e.escritores.get(writer)?.identidade !== autor) return nada('op de outra pessoa');
  } else if (op.kind !== KINDS['community.create'] || writer !== e.ds.communityKey.toString('hex')) {
    return nada('gênese fora de lugar');
  }

  let s = e;
  if (e.seq === 0) {
    const p: Pessoa = { identidade: autor, dias: [], visto: 0, escreveu: true, guardiaoDesde: 0, hora: null, disse: 0 };
    s = { ...e, criador: autor, escritores: new Map([[writer, p]]), escritorDe: new Map([[autor, writer]]), chegada: new Map([[autor, 0]]) };
  }
  const antes = s;
  s = aparece(s, writer, entrada ? null : op.ts);
  const estreia = reapareceu(antes, s, writer, regra);
  const rec = encodeHostRecord({ envelope: env, hostTs: s.hora, flags: 0, hostSig: ZERO64 });
  const r = foldRecord(s.ds, rec, s.seq);
  s = { ...s, ds: r.next, seq: s.seq + 1 };
  const efeitos: Efeito[] = [];
  const retirados: string[] = [];
  let motivo: Aposentado['motivo'] = 'saiu';

  const antigo = s.escritorDe.get(autor);
  if (r.decision === 'APPLIED' && entrada && antigo !== novo) {
    const escritores = new Map(s.escritores);
    const escritorDe = new Map(s.escritorDe);
    // A mesma pessoa em outro computador: o registro anterior dela deixa de valer.
    if (antigo !== undefined) { retirados.push(antigo); escritores.delete(antigo); motivo = 'trocado'; }
    escritores.set(novo!, { identidade: autor, dias: [Math.floor(s.hora / DIA)], visto: s.hora, escreveu: false, guardiaoDesde: null, hora: null, disse: 0 });
    escritorDe.set(autor, novo!);
    efeitos.push({ t: 'entra', writer: novo!, guardiao: false });
    // Quem já era membro só trocou de registro: guarda o lugar que tinha.
    const chegada = antigo !== undefined || (e.chegada.has(autor) && e.ds.members.get(autor)?.state === 'active') ? s.chegada : new Map(s.chegada).set(autor, s.seq);
    let aposentados = s.aposentados;
    if (aposentados.has(novo!)) { aposentados = new Map(aposentados); (aposentados as Map<string, Aposentado>).delete(novo!); }
    s = { ...s, escritores, escritorDe, chegada, aposentados };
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
  if (retirados.length > 0) s = retira(s, e, retirados, motivo, efeitos);
  const rev = revisa(s, regra, estreia || efeitos.length > 0 || retirados.length > 0);
  return { estado: rev.estado, efeitos: [...efeitos, ...rev.efeitos], decisao: r.decision, motivo: r.reason ?? null };
}

/** `antes`: o estado em que os retirados ainda estavam na lista. */
function retira(s: Estado, antes: Estado, retirados: readonly string[], motivo: Aposentado['motivo'], efeitos: Efeito[]): Estado {
  const guardava = new Set(retirados.filter((w) => (antes.escritores.get(w)?.guardiaoDesde ?? null) !== null));
  const aposentados = new Map(s.aposentados);
  for (const w of retirados) {
    aposentados.set(w, { identidade: antes.escritores.get(w)!.identidade, motivo });
    if (!guardava.has(w)) efeitos.push({ t: 'sai', writer: w });
  }
  return { ...s, aposentados, aRetirar: [...s.aRetirar, ...guardava] };
}

/** Uma prova de registro duplicado: isola o registro, não a pessoa. Ela continua membro. */
function isola(e: Estado, valor: Buffer, regra: Regra): Desfecho {
  const p = leProva(valor.subarray(1));
  const dono = p === null ? undefined : e.escritores.get(p.writer);
  if (p === null || dono === undefined) return { estado: e, efeitos: [], decisao: null, motivo: p === null ? 'prova falsa' : 'registro já fora' };
  const escritores = new Map(e.escritores);
  const escritorDe = new Map(e.escritorDe);
  escritores.delete(p.writer);
  escritorDe.delete(dono.identidade);
  const efeitos: Efeito[] = [];
  const s = retira({ ...e, escritores, escritorDe }, e, [p.writer], 'isolado', efeitos);
  const rev = revisa(s, regra, true);
  return { estado: rev.estado, efeitos: [...efeitos, ...rev.efeitos], decisao: null, motivo: null };
}

/** Um membro passa a escrever em outro registro. Não precisa de convite: já é membro. */
function troca(e: Estado, valor: Buffer, regra: Regra): Desfecho {
  const nada = (motivo: string): Desfecho => ({ estado: e, efeitos: [], decisao: null, motivo });
  if (valor.length !== TROCA) return nada('troca ilegível');
  const [novo, antigo, id] = [valor.toString('hex', 1, 33), valor.toString('hex', 33, 65), valor.toString('hex', 65, 97)];
  if (e.ds.members.get(id)?.state !== 'active') return nada('não é membro');
  if (e.escritores.has(novo) || e.aposentados.has(novo)) return nada('registro que não pode entrar');
  const atual = e.escritorDe.get(id);
  const isolado = e.aposentados.get(antigo);
  // Ou troca o atual, ou repõe o que foi isolado. Dois computadores com o mesmo registro isolado: o
  // primeiro pedido vale, o segundo não acha mais o que substituir.
  if (atual !== antigo && !(atual === undefined && isolado?.motivo === 'isolado' && isolado.identidade === id)) return nada('o registro a trocar não é o atual');
  if (!sodium.crypto_sign_verify_detached(Buffer.from(valor.subarray(97)), pedidoDeTroca(e.ds.communityKey, valor.subarray(1, 33), valor.subarray(33, 65)), Buffer.from(valor.subarray(65, 97)))) return nada('assinatura falsa');
  const escritores = new Map(e.escritores);
  if (atual !== undefined) escritores.delete(atual);
  escritores.set(novo, { identidade: id, dias: [Math.floor(e.hora / DIA)], visto: e.hora, escreveu: false, guardiaoDesde: null, hora: null, disse: 0 });
  const efeitos: Efeito[] = [{ t: 'entra', writer: novo, guardiao: false }];
  let s: Estado = { ...e, escritores, escritorDe: new Map(e.escritorDe).set(id, novo) };
  if (atual !== undefined) s = retira(s, e, [atual], 'trocado', efeitos);
  const rev = revisa(s, regra, true);
  return { estado: rev.estado, efeitos: [...efeitos, ...rev.efeitos], decisao: null, motivo: null };
}

/**
 * As pessoas de confiança que restam, sem as que sumiram. Se sobra menos de duas, valem também as
 * próximas a ter entrado: senão o grupo em que todas sumiram ficaria parado para sempre.
 */
export function restantes(e: Estado, fora: ReadonlySet<string>): string[] {
  const r = [...confiaveisDe(e)].filter((x) => !fora.has(x));
  if (r.length < 2) for (const [id] of [...e.chegada].sort((a, b) => a[1] - b[1])) if (r.length < 2 && !fora.has(id) && !r.includes(id) && e.escritorDe.has(id)) r.push(id);
  return r;
}

/** As pessoas por trás de uma lista de registros de guardiões. */
export const donosDe = (e: Estado, guardas: readonly string[]): (string | undefined)[] => guardas.map((w) => (e.escritores.get(w) ?? e.aposentados.get(w))?.identidade);

/**
 * Quem pode recomeçar: a maioria dos guardiões atuais, na hora; ou, quando a maioria deles se perdeu, a
 * maioria das pessoas de confiança que restam, e nunca uma só. O prazo de 7 dias é de cada um que
 * assina, no próprio relógio. Que `fora` seja mentira não dá para ver aqui: quem confere é `No.#seguiu`,
 * pela parte confirmada da ordem, e `computador.ts`, pelo que os guardiões antigos dizem.
 */
export function apoiam(e: Estado, guardas: readonly string[], fora: ReadonlySet<string>, quem: ReadonlySet<string>): boolean {
  const deles = donosDe(e, guardas);
  if (deles.some((x) => x === undefined)) return false;
  const lista = new Set(deles as string[]);
  // Quem duplicou o próprio registro não conta a favor, mas conta no total.
  for (const w of guardas) if (e.aposentados.get(w)?.motivo === 'isolado') lista.delete(e.aposentados.get(w)!.identidade);
  if ([...lista].filter((x) => quem.has(x)).length >= maioria(guardas.length)) return true;
  const perdidos = guardas.filter((w, i) => fora.has(deles[i]!) || ['isolado', 'trocado'].includes(e.aposentados.get(w)?.motivo ?? ''));
  if (guardas.length - perdidos.length >= maioria(guardas.length)) return false;
  const restam = restantes(e, fora);
  return restam.length > 0 && restam.filter((x) => quem.has(x)).length >= Math.max(Math.min(2, restam.length), maioria(restam.length));
}

export const horaDaRodada = (rodada: Buffer): number => Number(rodada.readBigUInt64BE());

/** Alguém da comunidade assinou este recomeço? É o que basta para outros poderem estar seguindo ele. */
export function assinaram(e: Estado, r: NonNullable<ReturnType<typeof leRecomeco>>): Set<string> {
  const assinado = pedidoDeRecomeco(e.ds.communityKey, r.corpo, r.rodada);
  const quem = new Set<string>();
  for (const a of r.apoios) {
    const id = a.identidade.toString('hex');
    if (!quem.has(id) && e.ds.members.get(id)?.state === 'active' && sodium.crypto_sign_verify_detached(Buffer.from(a.sig), assinado, Buffer.from(a.identidade))) quem.add(id);
  }
  return quem;
}

function recomeca(e: Estado, valor: Buffer): Desfecho {
  const nada = (motivo: string): Desfecho => ({ estado: e, efeitos: [], decisao: null, motivo });
  const r = leRecomeco(valor);
  if (r === null || valor[1] === VEREDITO.recusado) return nada('recomeço recusado');
  const quem = assinaram(e, r);
  const lista = r.lista.map((w) => w.toString('hex'));
  if (new Set(lista).size !== lista.length || lista.some((w) => e.escritores.get(w)?.escreveu !== true)) return nada('lista inválida');
  if (!apoiam(e, r.guardas.map((w) => w.toString('hex')), new Set(r.fora.map((x) => x.toString('hex'))), quem)) return nada('sem apoio');
  // Sem a maioria dos guardiões a hora oficial ficou parada. Se continuasse assim, quem sumiu há dias
  // pareceria visto agora há pouco e poderia voltar a guardião sem estar aqui. Quem assinou garante a hora
  // e está presente; quem o recomeço dá por sumido só volta a ser candidato quando escrever.
  const hora = Math.max(e.hora, horaDaRodada(r.rodada));
  const fora = new Set(r.fora.map((x) => x.toString('hex')));
  const escritores = new Map(e.escritores);
  for (const [w, x] of e.escritores) {
    const p = quem.has(x.identidade) ? { ...x, visto: hora } : fora.has(x.identidade) ? { ...x, escreveu: false } : x;
    if (lista.includes(w)) escritores.set(w, { ...p, guardiaoDesde: p.guardiaoDesde ?? hora });
    else escritores.set(w, p.guardiaoDesde === null ? p : { ...p, guardiaoDesde: null, hora: null });
  }
  const efeitos: Efeito[] = [];
  if (valor[1] === VEREDITO.vale) efeitos.push({ t: 'recomeca', lista, sistema: r.sistema.toString('hex'), ate: r.ate });
  else {
    // O Autobase já recomeçou e está refazendo a ordem: o que mudou no caminho volta ao combinado.
    for (const w of lista) efeitos.push({ t: 'entra', writer: w, guardiao: true });
    for (const [w, p] of e.escritores) if (p.guardiaoDesde !== null && !lista.includes(w)) efeitos.push({ t: 'entra', writer: w, guardiao: false });
    for (const w of e.aRetirar) efeitos.push({ t: 'sai', writer: w });
  }
  // A lista nova já não tem os que esperavam para sair.
  return { estado: comEpoca({ ...e, escritores, hora, aRetirar: [] }), efeitos, decisao: null, motivo: null };
}

/** Anota a lista de guardiões, se mudou. */
function comEpoca(e: Estado): Estado {
  const lista: string[] = [];
  for (const p of e.escritores.values()) if (p.guardiaoDesde !== null) lista.push(p.identidade);
  // Quem está para sair ainda conta para o Autobase, mas já não é ouvido.
  lista.sort((a, b) => Number(b === e.criador) - Number(a === e.criador) || (e.chegada.get(a) ?? 0) - (e.chegada.get(b) ?? 0) || (a < b ? -1 : 1));
  const antes = e.epocas.at(-1);
  if (antes !== undefined && antes.lista.length === lista.length && antes.lista.every((x, i) => x === lista[i])) return e;
  const n = (antes?.n ?? -1) + 1;
  const id = resumoDe('epoca/1', antes?.id ?? '', String(e.seq), String(e.hora), ...lista).toString('hex');
  return { ...e, epocas: [...e.epocas.slice(-(EPOCAS - 1)), { id, n, lista }] };
}

const MODERA = (['manage_community', 'kick_members', 'ban_members', 'manage_roles'] as const).map(permissionNumber);
/** As identidades de confiança, pelo estado atual. */
export function confiaveisDe(e: Estado): Set<string> {
  const gente = [];
  for (const p of e.escritores.values()) {
    const cargos = e.ds.members.get(p.identidade)?.roleIds ?? new Set<string>();
    const modera = [...cargos].some((id) => { const c = e.ds.roles.get(id); return c !== undefined && c.deletedAt === undefined && MODERA.some((x) => c.permissions.has(x)); });
    gente.push({ id: p.identidade, ordem: e.chegada.get(p.identidade) ?? Infinity, visto: p.visto, criador: p.identidade === e.criador, modera });
  }
  return confiaveis(gente, e.hora);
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
  const disse = declarada !== null && Number.isFinite(declarada) ? Math.max(p.disse, declarada) : p.disse;
  escritores.set(writer, { ...nova, dias, visto: hora, escreveu: true, disse });
  return { ...e, escritores, hora };
}

/**
 * Escreveu pela primeira vez, ou depois de um dia sem aparecer. É a hora de rever os guardiões: num
 * grupo que abre o app uma vez por dia, quando a hora oficial anda ninguém ainda apareceu, e só por ela
 * um guardião ausente nunca seria trocado.
 */
function reapareceu(antes: Estado, agora: Estado, writer: string, regra: Regra): boolean {
  const p = antes.escritores.get(writer);
  return p !== undefined && (!p.escreveu || agora.hora - p.visto > regra.recenteMs);
}

/** O próximo passo da lista de guardiões, se couber. No máximo um por hora oficial. */
function revisa(e: Estado, regra: Regra, forca: boolean): { estado: Estado; efeitos: Efeito[] } {
  const efeitos: Efeito[] = [];
  let s = e;
  const pendente = [...s.escritores.values()].some((p) => p.guardiaoDesde !== null && p.hora === null);
  if (e.seq >= 6 && (forca || pendente || s.aRetirar.length > 0 || s.revisado === 0 || s.hora - s.revisado >= REVISAO_MS)) {
    const hoje = Math.floor(s.hora / DIA);
    const cands: Candidato[] = [];
    const deConfianca = confiaveisDe(s);
    for (const [writer, p] of s.escritores) {
      cands.push({
        writer, visto: p.visto, escreveu: p.escreveu, criador: p.identidade === s.criador,
        dias: p.dias.filter((d) => d > hoje - JANELA_DIAS).length,
        guardiao: p.guardiaoDesde !== null, assumiu: p.guardiaoDesde !== null && p.hora !== null,
        confiavel: deConfianca.has(p.identidade),
      });
    }
    let t = proximaTroca(cands, s.hora, regra);
    if (s.aRetirar.length > 0 && !cands.some((c) => c.guardiao)) {
      // Todos os guardiões foram retirados: alguém que já escreveu assume na hora.
      const c = cands.filter((x) => x.escreveu).sort((a, b) => Number(b.criador) - Number(a.criador) || Number(b.confiavel) - Number(a.confiavel) || b.visto - a.visto || (a.writer < b.writer ? -1 : 1))[0];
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
  return { estado: comEpoca(s), efeitos };
}
