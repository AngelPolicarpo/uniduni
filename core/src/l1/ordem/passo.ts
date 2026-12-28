// O interpretador da comunidade: função pura de (estado, registro na ordem comum, hora oficial).
//
// Embrulha o `foldRecord`. O que ele acrescenta é o que não está escrito em nenhuma op: ligar cada
// registro ao seu autor, admitir e retirar escritores, escolher guardiões.
//
// Quem escreve e quem confirma saem daqui, do estado, e de nenhum outro lugar. A peça de ordem lê as duas
// listas e obedece: não há uma segunda lista que possa ficar diferente.
import sodium from 'sodium-native';
import { emptyState, foldRecord, type Decision, type DecisionState, type FoldResult } from '../fold/index.ts';
import { KINDS, decodeEnvelope, decodeOp } from '../opCodec/index.ts';
import { permissionNumber, topRank } from '../permissions/index.ts';
import { ZEROS, resumoDe } from './corte.ts';
import { DIA, JANELA_DIAS, REGRA_PADRAO, confiaveis, maioria, proximaTroca, type Candidato, type Regra } from './guardioes.ts';
import { leProva } from './prova.ts';

/**
 * Sobe a cada mudança que faça dois computadores chegarem a estados diferentes com os mesmos registros:
 * aqui, em `ordenacao.ts`, `corte.ts`, `guardioes.ts` ou no `fold`. Quem tem versões diferentes não troca
 * nada, e o app pede para atualizar. `test/l1/ordem/versao.test.ts` cobra a mudança do número.
 */
export const VERSAO_DAS_REGRAS = 1;

export const TAG = { op: 1, entrada: 2, presenca: 3, prova: 4, troca: 5, recomeco: 6 } as const;
/** O lugar de uma assinatura, para ler um pedido que ainda não tem nenhuma. */
export const ZERO96 = Buffer.alloc(96);

export type Pessoa = {
  readonly identidade: string;
  /** Dias (pela hora oficial) em que apareceu, em ordem crescente. */
  readonly dias: readonly number[];
  /** Quando apareceu pela última vez, pela hora oficial e com a folga de `GRAO`. */
  readonly visto: number;
  readonly escreveu: boolean;
  readonly guardiaoDesde: number | null;
  /** Só guardião: já gravou algo depois de escolhido. */
  readonly assumiu: boolean;
};

export type Estado = {
  readonly ds: DecisionState;
  /** Quantos registros o `fold` já viu: o `seq` do próximo. */
  readonly seq: number;
  readonly escritores: ReadonlyMap<string, Pessoa>;
  readonly escritorDe: ReadonlyMap<string, string>;
  readonly criador: string | null;
  /** Hora oficial do último registro (`horaDe`). Nunca anda para trás. */
  readonly hora: number;
  readonly revisado: number;
  /** Em que posição cada pessoa entrou: os primeiros contam como confiáveis. */
  readonly chegada: ReadonlyMap<string, number>;
  /** Registros que não valem mais. Nunca voltam: um pedido antigo repetido não serve. */
  readonly aposentados: ReadonlyMap<string, Aposentado>;
};

export type Aposentado = { readonly identidade: string; readonly motivo: 'saiu' | 'trocado' | 'isolado' };
export type Desfecho = {
  readonly estado: Estado;
  /** `null` = o registro não era uma op (presença) ou foi ignorado antes do `fold`. */
  readonly decisao: Decision | null;
  readonly motivo: string | null;
  /** O que o `fold` devolveu: é daqui que o banco se atualiza. */
  readonly res: FoldResult | null;
};

export function inicial(chave: Buffer): Estado {
  return { ds: emptyState(chave), seq: 0, escritores: new Map(), escritorDe: new Map(), criador: null, hora: 0, revisado: 0, chegada: new Map(), aposentados: new Map() };
}

/**
 * A hora oficial de um registro: a que quem escreveu declarou, sem voltar antes do registro anterior nem
 * passar de `limite`. Num corte, `limite` é a hora do corte: quem adianta o relógio não ganha nada, e quem
 * escreveu sem internet entra com a hora em que chegou.
 */
export const horaDe = (e: Estado, ts: number, limite: number): number => Math.max(e.hora, Math.min(ts, limite));

/** O que o candidato assina para ligar o registro dele à identidade dele. */
export const vinculo = (chave: Uint8Array, writer: Uint8Array): Buffer => resumoDe('writer/1', chave, writer);
/**
 * "Este registro meu passa a valer no lugar daquele." Diz qual sai: um pedido antigo, repetido por
 * outra pessoa, não troca o registro atual.
 */
export const pedidoDeTroca = (chave: Uint8Array, novo: Uint8Array, antigo: Uint8Array): Buffer => resumoDe('troca/1', chave, novo, antigo);

/** troca (1) | novo (32) | antigo (32) | identidade (32) | assinatura (64) */
const TROCA = 161;

export type Recomeco = {
  /** O último corte que quem assina tem, e a altura em que o recomeço entra. */
  readonly sistema: Buffer; readonly ate: number;
  /** Pessoas: os guardiões de agora e os que passam a ser. */
  readonly guardas: readonly Buffer[]; readonly lista: readonly Buffer[];
  /** Quem os que assinam não veem há mais que o prazo. */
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
/** `rodada`: hora (8) | identidade de quem propôs (32). Duas propostas nunca têm a mesma. */
export const RODADA = 40;
export const pedidoDeRecomeco = (chave: Uint8Array, corpo: Uint8Array, rodada: Uint8Array): Buffer => resumoDe('recomeco/1', chave, rodada, corpo);
export type RecomecoLido = Recomeco & { corpo: Buffer; rodada: Buffer; apoios: { identidade: Buffer; sig: Buffer }[] };
/** recomeço (1) | corpo | rodada (40) | (identidade (32) | assinatura (64))… */
export function leRecomeco(valor: Buffer): RecomecoLido | null {
  const INICIO = 40;
  if (valor.length < INICIO || valor[0] !== TAG.recomeco) return null;
  const [g, l, f] = [valor[37]!, valor[38]!, valor[39]!];
  const corpo = INICIO + 32 * (g + l + f);
  const fim = corpo + RODADA;
  if (g === 0 || l === 0 || valor.length <= fim || (valor.length - fim) % 96 !== 0) return null;
  const partes = (de: number, n: number): Buffer[] => Array.from({ length: n }, (_, i) => valor.subarray(INICIO + 32 * (de + i), INICIO + 32 * (de + i + 1)));
  const apoios = [];
  for (let i = fim; i < valor.length; i += 96) apoios.push({ identidade: valor.subarray(i, i + 32), sig: valor.subarray(i + 32, i + 96) });
  return {
    sistema: valor.subarray(1, 33), ate: valor.readUInt32BE(33), corpo: valor.subarray(1, corpo), rodada: valor.subarray(corpo, fim), apoios,
    guardas: partes(0, g), lista: partes(g, l), fora: partes(g + l, f),
  };
}
export const montaRecomeco = (corpo: Uint8Array, rodada: Uint8Array, apoios: readonly { identidade: Uint8Array; sig: Uint8Array }[]): Buffer =>
  Buffer.concat([Buffer.from([TAG.recomeco]), corpo, rodada, ...apoios.flatMap((a) => [a.identidade, a.sig])]);
export const horaDaRodada = (rodada: Buffer): number => Number(rodada.readBigUInt64BE());

const SAIDA: ReadonlySet<number> = new Set([KINDS['mod.kick'], KINDS['mod.ban'], KINDS['member.leave']]);
const REVISAO_MS = 60 * 60 * 1000;
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');

/**
 * `writer` = `ZEROS`: veio num corte, e não no registro de alguém. `t` é a hora oficial (`horaDe`).
 * `conferida`: a assinatura destes mesmos bytes já foi conferida neste computador.
 */
export function passo(e: Estado, writer: string, valor: Buffer, t: number, regra: Regra = REGRA_PADRAO, conferida = false): Desfecho {
  const nada = (motivo: string): Desfecho => ({ estado: e, decisao: null, motivo, res: null });
  const tag = valor[0];
  if (tag === TAG.presenca) {
    if (valor.length !== 1 || !e.escritores.has(writer)) return nada('presença inválida');
    const s = aparece(e, writer, t, true, regra);
    return { estado: revisa(s, regra, reapareceu(e, s, writer, regra)), decisao: null, motivo: null, res: null };
  }
  if (tag === TAG.prova) return isola(e, valor, writer === ZEROS, t, regra);
  if (tag === TAG.troca) return troca(e, valor, t, regra);
  if (tag === TAG.recomeco) return writer === ZEROS ? recomeca(e, valor, regra) : nada('recomeço fora de um corte');
  if (tag !== TAG.op && tag !== TAG.entrada) return nada('registro desconhecido');

  const entrada = tag === TAG.entrada;
  const env = valor.subarray(entrada ? 97 : 1);
  const envelope = decodeEnvelope(env);
  const op = envelope === null ? null : decodeOp(envelope.op);
  if (op === null) return nada('envelope ilegível');
  const autor = hex(op.author);
  const novo = entrada ? valor.toString('hex', 1, 33) : null;

  if (entrada) {
    // Quem entra ainda não escreve: um membro grava o pedido por ele. A assinatura prova que o
    // registro é mesmo de quem pede, e o convite é conferido pelo `fold` (R-9).
    if (op.kind !== KINDS['member.join'] || e.seq === 0) return nada('entrada sem member.join');
    const sig = Buffer.from(valor.subarray(33, 97));
    const v = vinculo(e.ds.communityKey, valor.subarray(1, 33));
    if (!conferida && !sodium.crypto_sign_verify_detached(sig, v, op.author)) return nada('vínculo falso');
    const dono = e.escritores.get(novo!);
    if (dono !== undefined && dono.identidade !== autor) return nada('registro de outra pessoa');
    // Quem saiu pode voltar com o registro que tinha; o trocado e o isolado não voltam.
    if ((e.aposentados.get(novo!)?.motivo ?? 'saiu') !== 'saiu') return nada('registro que já não vale');
  } else if (e.seq > 0) {
    // Cada um só grava o que é seu. Sem isto, um membro repassaria a mensagem 5 de alguém antes
    // da 4, e a 4 seria recusada como repetida.
    if (e.escritores.get(writer)?.identidade !== autor) return nada('op de outra pessoa');
  } else if (op.kind !== KINDS['community.create'] || writer !== hex(e.ds.communityKey)) {
    return nada('gênese fora de lugar');
  }

  let s = e;
  if (e.seq === 0) {
    const p: Pessoa = { identidade: autor, dias: [], visto: 0, escreveu: true, guardiaoDesde: 0, assumiu: false };
    s = { ...e, criador: autor, escritores: new Map([[writer, p]]), escritorDe: new Map([[autor, writer]]), chegada: new Map([[autor, 0]]) };
  }
  const antes = s;
  s = aparece(s, writer, t, !entrada, regra);
  const estreia = reapareceu(antes, s, writer, regra);
  const r = foldRecord(s.ds, { envelope: env, hostTs: t, conferida }, s.seq);
  s = { ...s, ds: r.next, seq: s.seq + 1 };
  const lista = s.escritorDe;

  const antigo = s.escritorDe.get(autor);
  if (r.decision === 'APPLIED' && entrada && antigo !== novo) {
    // A mesma pessoa em outro computador: o registro anterior dela deixa de valer, e o lugar é o mesmo.
    const p = antigo === undefined ? undefined : s.escritores.get(antigo);
    s = poeRegistro(s, novo!, p === undefined ? recem(autor, s.hora) : { ...p, escreveu: false });
    if (antigo !== undefined) s = retira(s, [antigo], 'trocado');
    if (antigo === undefined && !(e.chegada.has(autor) && e.ds.members.get(autor)?.state === 'active')) s = { ...s, chegada: new Map(s.chegada).set(autor, s.seq) };
    if (s.aposentados.has(novo!)) { const a = new Map(s.aposentados); a.delete(novo!); s = { ...s, aposentados: a }; }
  } else if (r.decision === 'APPLIED' && SAIDA.has(op.kind)) {
    const saem: string[] = [];
    for (const [w, p] of s.escritores) if (s.ds.members.get(p.identidade)?.state !== 'active') saem.push(w);
    if (saem.length > 0) s = retira(s, saem, 'saiu');
  }
  return { estado: revisa(s, regra, estreia || s.escritorDe !== lista), decisao: r.decision, motivo: r.reason ?? null, res: r };
}

const recem = (identidade: string, hora: number): Pessoa => ({ identidade, dias: [Math.floor(hora / DIA)], visto: hora, escreveu: false, guardiaoDesde: null, assumiu: false });

function poeRegistro(e: Estado, w: string, p: Pessoa): Estado {
  return { ...e, escritores: new Map(e.escritores).set(w, p), escritorDe: new Map(e.escritorDe).set(p.identidade, w) };
}
function retira(e: Estado, saem: readonly string[], motivo: Aposentado['motivo']): Estado {
  const escritores = new Map(e.escritores);
  const escritorDe = new Map(e.escritorDe);
  const aposentados = new Map(e.aposentados);
  for (const w of saem) {
    const { identidade } = escritores.get(w)!;
    escritores.delete(w);
    if (escritorDe.get(identidade) === w) escritorDe.delete(identidade);
    aposentados.set(w, { identidade, motivo });
  }
  return { ...e, escritores, escritorDe, aposentados };
}

/**
 * Uma prova de registro duplicado: isola o registro, não a pessoa. Ela continua membro. De um registro que
 * não é de ninguém, só vale a que veio num corte: qualquer um fabrica provas contra registros que inventou.
 */
function isola(e: Estado, valor: Buffer, doCorte: boolean, t: number, regra: Regra): Desfecho {
  const fim = (estado: Estado, motivo: string | null): Desfecho => ({ estado, decisao: null, motivo, res: null });
  const p = leProva(valor.subarray(1));
  if (p === null) return fim(e, 'prova falsa');
  if (!e.escritores.has(p.writer)) {
    if (!doCorte || e.aposentados.has(p.writer)) return fim(e, 'registro já fora');
    return fim({ ...e, hora: t, aposentados: new Map(e.aposentados).set(p.writer, { identidade: '', motivo: 'isolado' }) }, null);
  }
  return fim(revisa({ ...retira(e, [p.writer], 'isolado'), hora: t }, regra, true), null);
}

/** Um membro passa a escrever em outro registro. Não precisa de convite: já é membro. */
function troca(e: Estado, valor: Buffer, t: number, regra: Regra): Desfecho {
  const nada = (motivo: string): Desfecho => ({ estado: e, decisao: null, motivo, res: null });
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
  const p = atual === undefined ? undefined : e.escritores.get(atual);
  let s = poeRegistro({ ...e, hora: t }, novo, p === undefined ? recem(id, t) : { ...p, escreveu: false });
  if (atual !== undefined) s = retira(s, [atual], 'trocado');
  return { estado: revisa(s, regra, true), decisao: null, motivo: null, res: null };
}

/** Quem criou, depois quem entrou antes. Conta falsa chega sempre por último. */
export function porChegada(e: Estado): (a: string, b: string) => number {
  const lugar = (id: string): number => (id === e.criador ? -1 : (e.chegada.get(id) ?? Number.MAX_SAFE_INTEGER));
  return (a, b) => lugar(a) - lugar(b) || (a < b ? -1 : a > b ? 1 : 0);
}
/**
 * Os guardiões, na ordem que desempata. Se a lista ficou vazia (todos saíram e ninguém mais tinha escrito),
 * vale quem está há mais tempo: sem ninguém, nada mais se confirmaria.
 */
export function guardioesDe(e: Estado): string[] {
  const gente = [...e.escritores.values()];
  const v = gente.filter((p) => p.guardiaoDesde !== null).map((p) => p.identidade).sort(porChegada(e));
  return v.length > 0 ? v : gente.map((p) => p.identidade).sort(porChegada(e)).slice(0, 1);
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

/**
 * Quem pode recomeçar, quando a maioria dos guardiões sumiu: a maioria das pessoas de confiança que restam, e
 * nunca uma só. O prazo de 7 dias é de cada um que assina, no próprio relógio. Que `fora` seja mentira não dá
 * para ver aqui: quem confere é `recomeco.ts`, pela cadeia que os sumidos continuaram e por quem está à vista.
 */
export function apoiam(e: Estado, guardas: readonly string[], fora: ReadonlySet<string>, quem: ReadonlySet<string>): boolean {
  if (guardas.length - guardas.filter((id) => fora.has(id)).length >= maioria(guardas.length)) return false;
  const restam = restantes(e, fora);
  return restam.length > 0 && restam.filter((x) => quem.has(x)).length >= Math.max(Math.min(2, restam.length), maioria(restam.length));
}

/** Os membros que assinaram este recomeço de verdade. */
export function assinaram(e: Estado, r: RecomecoLido): Set<string> {
  const assinado = pedidoDeRecomeco(e.ds.communityKey, r.corpo, r.rodada);
  const quem = new Set<string>();
  for (const a of r.apoios) {
    const id = hex(a.identidade);
    if (!quem.has(id) && e.ds.members.get(id)?.state === 'active' && sodium.crypto_sign_verify_detached(Buffer.from(a.sig), assinado, Buffer.from(a.identidade))) quem.add(id);
  }
  return quem;
}

function recomeca(e: Estado, valor: Buffer, regra: Regra): Desfecho {
  const nada = (motivo: string): Desfecho => ({ estado: e, decisao: null, motivo, res: null });
  const r = leRecomeco(valor);
  if (r === null) return nada('recomeço ilegível');
  const [guardas, lista] = [r.guardas.map(hex), r.lista.map(hex)];
  if (guardas.join() !== guardioesDe(e).join()) return nada('guardiões diferentes');
  if (new Set(lista).size !== lista.length || [...lista].sort(porChegada(e)).join() !== lista.join() || lista.some((id) => e.escritores.get(e.escritorDe.get(id) ?? '')?.escreveu !== true)) return nada('lista inválida');
  const quando = horaDaRodada(r.rodada);
  if (quando < e.hora + regra.sumidoMs) return nada('cedo demais: a ordem andou há menos que o prazo');
  const fora = new Set(r.fora.map(hex));
  const quem = assinaram(e, r);
  if (!apoiam(e, guardas, fora, quem)) return nada('sem apoio');
  // Sem a maioria dos guardiões a hora oficial ficou parada. Se continuasse assim, quem sumiu há dias
  // pareceria visto agora há pouco e poderia voltar a guardião sem estar aqui. Quem assinou garante a hora
  // e está presente; quem o recomeço dá por sumido só volta a ser candidato quando escrever.
  const escritores = new Map(e.escritores);
  for (const [w, x] of e.escritores) {
    const p = quem.has(x.identidade) ? { ...x, visto: quando } : fora.has(x.identidade) ? { ...x, escreveu: false } : x;
    escritores.set(w, lista.includes(x.identidade) ? { ...p, guardiaoDesde: p.guardiaoDesde ?? quando } : { ...p, guardiaoDesde: null, assumiu: false });
  }
  return { estado: { ...e, escritores, hora: quando }, decisao: null, motivo: null, res: null };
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

// ── Para a ordem ────────────────────────────────────────────────────────────────────────

/** Mensagens, reações e o que a pessoa faz consigo mesma: entre simultâneas, vale só a hora. */
const COMUNS: ReadonlySet<number> = new Set((['message.send', 'message.edit', 'message.delete', 'message.pin', 'reaction.set', 'thread.create', 'member.join', 'member.leave', 'member.setBlobsCore', 'identity.update'] as const).map((k) => KINDS[k]));
export function acaoDe(valor: Buffer): { autor: string; manda: boolean } | null {
  const env = valor[0] === TAG.op ? decodeEnvelope(valor.subarray(1)) : null;
  const op = env === null ? null : decodeOp(env.op);
  return op === null ? null : { autor: hex(op.author), manda: !COMUNS.has(op.kind) };
}
/** O cargo mais alto da pessoa, num texto que se compara: maior manda mais. */
export function autoridadeDe(e: Estado, id: string): string | null {
  const m = e.ds.members.get(id);
  if (m?.state !== 'active') return null;
  return topRank([...m.roleIds], (x) => { const c = e.ds.roles.get(x); return c === undefined || c.deletedAt !== undefined ? undefined : { id: x, rank: c.rank, permissions: [], isFounder: c.isFounder, isDefault: c.isDefault }; });
}

// ── Presença e revisão dos guardiões ────────────────────────────────────────────────────

/** `visto` só anda de tanto em tanto (10 min no app): senão cada mensagem copiaria a lista de todos. */
const GRAO = 144;

/** A hora passa a ser `t`, e fica marcada a presença de quem escreveu. `dele`: o registro é da própria pessoa. */
function aparece(e: Estado, writer: string, t: number, dele: boolean, regra: Regra): Estado {
  const p = e.escritores.get(writer);
  if (p === undefined) return e.hora === t ? e : { ...e, hora: t };
  const dia = Math.floor(t / DIA);
  const assumiu = p.assumiu || (dele && p.guardiaoDesde !== null);
  if (p.escreveu && p.assumiu === assumiu && p.dias.at(-1) === dia && t - p.visto < regra.recenteMs / GRAO) return e.hora === t ? e : { ...e, hora: t };
  const dias = p.dias.at(-1) === dia ? p.dias : [...p.dias.filter((d) => d > dia - JANELA_DIAS && d < dia), dia];
  return { ...e, hora: t, escritores: new Map(e.escritores).set(writer, { ...p, dias, visto: t, escreveu: true, assumiu }) };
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

/** Há guardiões? Algum ainda não assumiu? Lembrado enquanto a lista de pessoas não muda. */
const situacoes = new WeakMap<ReadonlyMap<string, Pessoa>, { algum: boolean; pendente: boolean }>();
function situacao(escritores: ReadonlyMap<string, Pessoa>): { algum: boolean; pendente: boolean } {
  let s = situacoes.get(escritores);
  if (s === undefined) {
    s = { algum: false, pendente: false };
    for (const p of escritores.values()) if (p.guardiaoDesde !== null) { s.algum = true; if (!p.assumiu) s.pendente = true; }
    situacoes.set(escritores, s);
  }
  return s;
}

/** O próximo passo da lista de guardiões, se couber. No máximo um por hora oficial. */
function revisa(e: Estado, regra: Regra, forca: boolean): Estado {
  const { algum, pendente } = situacao(e.escritores);
  if (e.seq < 6 || !(forca || pendente || !algum || e.revisado === 0 || e.hora - e.revisado >= REVISAO_MS)) return e;
  const hoje = Math.floor(e.hora / DIA);
  const cands: Candidato[] = [];
  const deConfianca = confiaveisDe(e);
  for (const [writer, p] of e.escritores) {
    cands.push({
      writer, visto: p.visto, escreveu: p.escreveu, criador: p.identidade === e.criador,
      dias: p.dias.filter((d) => d > hoje - JANELA_DIAS).length,
      guardiao: p.guardiaoDesde !== null, assumiu: p.guardiaoDesde !== null && p.assumiu,
      confiavel: deConfianca.has(p.identidade),
    });
  }
  let t = proximaTroca(cands, e.hora, regra);
  if (!algum) {
    // Todos os guardiões foram retirados: alguém que já escreveu assume na hora.
    const c = cands.filter((x) => x.escreveu).sort((a, b) => Number(b.criador) - Number(a.criador) || Number(b.confiavel) - Number(a.confiavel) || b.visto - a.visto || (a.writer < b.writer ? -1 : 1))[0];
    t = { entram: c === undefined ? [] : [c.writer], saem: [] };
  }
  if (t.entram.length === 0 && t.saem.length === 0) return { ...e, revisado: e.hora };
  const escritores = new Map(e.escritores);
  for (const w of t.entram) escritores.set(w, { ...escritores.get(w)!, guardiaoDesde: e.hora, assumiu: false });
  for (const w of t.saem) escritores.set(w, { ...escritores.get(w)!, guardiaoDesde: null, assumiu: false });
  return { ...e, escritores, revisado: e.hora };
}
