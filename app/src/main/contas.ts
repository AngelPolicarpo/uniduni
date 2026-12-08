/**
 * §3.6 — as contas de uma instalação: o registro `contas.json` e o caminho de cada conta.
 *
 * **Sem `electron` de propósito**, no mesmo padrão de `ambienteDoNucleo.ts`: o utility importa
 * `diretorioDaConta` daqui (o núcleo valida o `id` pela MESMA regra do main, §3.6), e o
 * `smoke:contas` exercita o registro e as duas decisões puras em Node puro, sem abrir app.
 *
 * O registro é do main e só dele. Nada aqui é segredo: o `resumo` é o perfil local que o
 * núcleo de cada conta informa (§15.7 `account.identity`), e serve para listar as contas sem
 * abrir o banco de nenhuma. Faltando ou ilegível, ele é refeito varrendo os diretórios.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** A primeira conta: mora em `<userData>/p2p`, onde a instalação de uma conta só sempre morou. */
export const CONTA_PADRAO = 'padrao';
export const NOME_DO_REGISTRO = 'contas.json';
const SUBDIRETORIO_PADRAO = 'p2p';
const SUBDIRETORIO_DAS_CONTAS = 'contas';
const ID_ALEATORIO = /^[0-9a-f]{16}$/;

export type ResumoDaConta = {
  readonly publicKey: string;
  readonly handle: string;
  readonly displayName: string;
  readonly avatarColor: number;
};

export type EntradaDeConta = {
  readonly id: string;
  readonly resumo: ResumoDaConta | null;
  readonly criadaEm: number;
  readonly ultimoUsoEm: number;
};

export type RegistroDeContas = {
  readonly versao: 1;
  readonly ativa: string;
  readonly contas: readonly EntradaDeConta[];
  readonly removerPendente: readonly string[];
};

/** §3.6 — `padrao` ou 16 hexadecimais minúsculos. Nada mais vira caminho. */
export function idDeContaValido(id: unknown): id is string {
  return id === CONTA_PADRAO || (typeof id === 'string' && ID_ALEATORIO.test(id));
}

/**
 * §3.6 — **o único caminho para o diretório de uma conta.** Todo `rm -r` de conta passa por
 * aqui, então a função recusa qualquer `id` fora da regra e confere, por cima da regra, que o
 * resultado está DENTRO de `<userData>` e não é o próprio `<userData>`. A segunda conferência
 * é redundante com a primeira de propósito: um engano na expressão regular não pode virar o
 * apagamento da instalação inteira.
 */
export function diretorioDaConta(userData: string, id: string): string {
  if (!idDeContaValido(id)) {
    throw Object.assign(new Error(`id de conta inválido: ${JSON.stringify(id).slice(0, 40)}`), { code: 'E_VALIDATION' });
  }
  const raiz = path.resolve(userData);
  const dir =
    id === CONTA_PADRAO ? path.join(raiz, SUBDIRETORIO_PADRAO) : path.join(raiz, SUBDIRETORIO_DAS_CONTAS, id);
  if (dir === raiz || !dir.startsWith(raiz + path.sep)) {
    throw Object.assign(new Error('diretório de conta fora da raiz de dados'), { code: 'E_VALIDATION' });
  }
  return dir;
}

function resumoValido(r: unknown): r is ResumoDaConta {
  if (r === null || typeof r !== 'object') return false;
  const x = r as Record<string, unknown>;
  return (
    typeof x.publicKey === 'string' &&
    /^[0-9a-f]{64}$/.test(x.publicKey) &&
    typeof x.handle === 'string' &&
    typeof x.displayName === 'string' &&
    typeof x.avatarColor === 'number' &&
    Number.isInteger(x.avatarColor)
  );
}

/** Copia só os quatro campos: nada que o núcleo mande a mais entra no registro. */
export function normalizarResumo(r: unknown): ResumoDaConta | null {
  if (!resumoValido(r)) return null;
  return {
    publicKey: r.publicKey.toLowerCase(),
    handle: r.handle.slice(0, 64),
    displayName: r.displayName.slice(0, 128),
    avatarColor: r.avatarColor,
  };
}

/** Uma conta numa instalação sem registro: a `padrao`, ativa, ainda sem identidade conhecida. */
export function registroInicial(agora: number): RegistroDeContas {
  return {
    versao: 1,
    ativa: CONTA_PADRAO,
    contas: [{ id: CONTA_PADRAO, resumo: null, criadaEm: agora, ultimoUsoEm: agora }],
    removerPendente: [],
  };
}

/**
 * Lê o que estiver no arquivo e devolve um registro coerente, ou `null` se não há o que
 * aproveitar. Linhas inválidas caem; `ativa` que não é de nenhuma linha vira a de uso mais
 * recente — o registro é atalho, e um atalho torto não pode impedir o app de abrir.
 */
export function interpretarRegistro(bruto: unknown): RegistroDeContas | null {
  if (bruto === null || typeof bruto !== 'object') return null;
  const r = bruto as Record<string, unknown>;
  if (r.versao !== 1 || !Array.isArray(r.contas)) return null;
  const vistos = new Set<string>();
  const contas: EntradaDeConta[] = [];
  for (const c of r.contas as unknown[]) {
    if (c === null || typeof c !== 'object') continue;
    const x = c as Record<string, unknown>;
    if (!idDeContaValido(x.id) || vistos.has(x.id)) continue;
    vistos.add(x.id);
    const criadaEm = typeof x.criadaEm === 'number' && Number.isFinite(x.criadaEm) ? x.criadaEm : 0;
    const ultimoUsoEm = typeof x.ultimoUsoEm === 'number' && Number.isFinite(x.ultimoUsoEm) ? x.ultimoUsoEm : criadaEm;
    contas.push({ id: x.id, resumo: normalizarResumo(x.resumo), criadaEm, ultimoUsoEm });
  }
  if (contas.length === 0) return null;
  const removerPendente = Array.isArray(r.removerPendente)
    ? [...new Set((r.removerPendente as unknown[]).filter(idDeContaValido))].filter((id) => !vistos.has(id))
    : [];
  const ativa = idDeContaValido(r.ativa) && vistos.has(r.ativa) ? r.ativa : maisRecente(contas)!.id;
  return { versao: 1, ativa, contas, removerPendente };
}

function maisRecente(contas: readonly EntradaDeConta[]): EntradaDeConta | undefined {
  return [...contas].sort((a, b) => b.ultimoUsoEm - a.ultimoUsoEm || b.criadaEm - a.criadaEm)[0];
}

/**
 * §3.6 regra 3 — o registro é reconstruível: varre `p2p/` e cada `contas/<id>/`, com `resumo` nulo até
 * cada conta abrir de novo, e ativa `padrao` se existir, senão a primeira encontrada. Sem
 * diretório nenhum, é a instalação nova: uma `padrao` vazia.
 */
export function reconstruirRegistro(userData: string, agora: number): RegistroDeContas {
  const contas: EntradaDeConta[] = [];
  const nova = (id: string): EntradaDeConta => ({ id, resumo: null, criadaEm: agora, ultimoUsoEm: agora });
  if (fs.existsSync(diretorioDaConta(userData, CONTA_PADRAO))) contas.push(nova(CONTA_PADRAO));
  let nomes: string[] = [];
  try {
    nomes = fs.readdirSync(path.join(path.resolve(userData), SUBDIRETORIO_DAS_CONTAS)).sort();
  } catch {}
  for (const nome of nomes) {
    if (!idDeContaValido(nome) || nome === CONTA_PADRAO) continue;
    try {
      if (fs.statSync(diretorioDaConta(userData, nome)).isDirectory()) contas.push(nova(nome));
    } catch {}
  }
  if (contas.length === 0) return registroInicial(agora);
  return { versao: 1, ativa: contas[0]!.id, contas, removerPendente: [] };
}

export function caminhoDoRegistro(userData: string): string {
  return path.join(path.resolve(userData), NOME_DO_REGISTRO);
}

/** Lê o registro do disco; faltando ou ilegível, reconstrói (§3.6 regra 3). */
export function lerRegistro(userData: string, agora: number): { registro: RegistroDeContas; reconstruido: boolean } {
  try {
    const lido = interpretarRegistro(JSON.parse(fs.readFileSync(caminhoDoRegistro(userData), 'utf8')));
    if (lido !== null) return { registro: lido, reconstruido: false };
  } catch {}
  return { registro: reconstruirRegistro(userData, agora), reconstruido: true };
}

/**
 * §3.6 regra 1 — gravação atômica: temporário, `fsync`, `rename`. Lança se falhar, e quem
 * chamou aborta a operação ANTES de qualquer efeito (uma troca que não gravou não encerra o
 * núcleo).
 */
export function gravarRegistro(userData: string, registro: RegistroDeContas): void {
  const destino = caminhoDoRegistro(userData);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const tmp = `${destino}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, `${JSON.stringify(registro, null, 2)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, destino);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
    throw err;
  }
}

export function buscarConta(registro: RegistroDeContas, id: string): EntradaDeConta | undefined {
  return registro.contas.find((c) => c.id === id);
}

/** A conta passa a ser a ativa e ganha `ultimoUsoEm`. Conta desconhecida não muda nada. */
export function tornarAtiva(registro: RegistroDeContas, id: string, agora: number): RegistroDeContas {
  if (buscarConta(registro, id) === undefined) return registro;
  return {
    ...registro,
    ativa: id,
    contas: registro.contas.map((c) => (c.id === id ? { ...c, ultimoUsoEm: agora } : c)),
  };
}

/** §15.7 `account.identity` — o resumo informado pelo núcleo da conta, ou `null` depois do wipe. */
export function aplicarResumo(registro: RegistroDeContas, id: string, resumo: unknown): RegistroDeContas {
  if (buscarConta(registro, id) === undefined) return registro;
  const r = resumo === null ? null : normalizarResumo(resumo);
  if (resumo !== null && r === null) return registro;
  return { ...registro, contas: registro.contas.map((c) => (c.id === id ? { ...c, resumo: r } : c)) };
}

/** Um `id` novo que não é de conta nenhuma nem de diretório à espera de remoção. */
export function novoIdDeConta(registro: RegistroDeContas, sortear: () => string = () => crypto.randomBytes(8).toString('hex')): string {
  for (let i = 0; i < 16; i++) {
    const id = sortear();
    if (idDeContaValido(id) && id !== CONTA_PADRAO && buscarConta(registro, id) === undefined && !registro.removerPendente.includes(id)) {
      return id;
    }
  }
  throw Object.assign(new Error('não foi possível sortear um id de conta livre'), { code: 'E_INTERNAL' });
}

/**
 * §3.6 "Adicionar uma conta" — a linha nova, já ativa. **No máximo uma conta sem identidade:**
 * quem já está numa conta vazia não adiciona outra (devolve `E_VALIDATION`); a conta vazia sai
 * por "Voltar", que a descarta.
 */
export function novaConta(
  registro: RegistroDeContas,
  agora: number,
  sortear?: () => string,
): { ok: true; registro: RegistroDeContas; id: string } | { ok: false; code: 'E_VALIDATION' } {
  if (buscarConta(registro, registro.ativa)?.resumo === null) return { ok: false, code: 'E_VALIDATION' };
  const id = novoIdDeConta(registro, sortear);
  const comNova: RegistroDeContas = {
    ...registro,
    contas: [...registro.contas, { id, resumo: null, criadaEm: agora, ultimoUsoEm: agora }],
  };
  return { ok: true, registro: tornarAtiva(comNova, id, agora), id };
}

/**
 * §3.6 "Remover uma conta" — tira a linha. Se era a ativa, a ativa passa à de uso mais
 * recente; sem nenhuma, nasce uma conta vazia **com `id` novo**. Um `id` nunca é reusado: o
 * renderer guarda estado local por conta (`<nome>@<id>`), e uma escrita tardia da conta
 * removida reapareceria na conta que herdasse o mesmo `id`. `pendente` põe o `id` em
 * `removerPendente` — o diretório não saiu.
 */
export function removerConta(
  registro: RegistroDeContas,
  id: string,
  agora: number,
  opcoes: { pendente?: boolean; sortear?: () => string } = {},
): RegistroDeContas {
  const contas = registro.contas.filter((c) => c.id !== id);
  const removerPendente =
    opcoes.pendente === true && !registro.removerPendente.includes(id)
      ? [...registro.removerPendente, id]
      : registro.removerPendente;
  let base: RegistroDeContas = { ...registro, contas, removerPendente };
  if (contas.length === 0) {
    const novoId = novoIdDeConta(base, opcoes.sortear);
    return { ...base, contas: [{ id: novoId, resumo: null, criadaEm: agora, ultimoUsoEm: agora }], ativa: novoId };
  }
  if (registro.ativa !== id) return base;
  return tornarAtiva(base, maisRecente(contas)!.id, agora);
}

/** O diretório que esperava remoção finalmente saiu. */
export function concluirRemocao(registro: RegistroDeContas, id: string): RegistroDeContas {
  return { ...registro, removerPendente: registro.removerPendente.filter((x) => x !== id) };
}

/**
 * Apaga o diretório da conta. Devolve `false` se ele ficou (arquivo preso no Windows, por
 * exemplo) — o `id` vai a `removerPendente` e o main tenta de novo no próximo boot.
 */
export function apagarDiretorioDaConta(userData: string, id: string): boolean {
  const dir = diretorioDaConta(userData, id);
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {}
  return !fs.existsSync(dir);
}

/** §3.6/§5.5 — as chaves públicas das OUTRAS contas, para a recusa de `E_IDENTITY_IN_OTHER_ACCOUNT`. */
export function outrasIdentidades(registro: RegistroDeContas, contaAtual: string | null): string[] {
  return registro.contas
    .filter((c) => c.id !== contaAtual && c.resumo !== null)
    .map((c) => c.resumo!.publicKey);
}

/** A conta com identidade de uso mais recente além desta — o "Abrir <outra conta>" da caixa de erro. */
export function outraContaParaAbrir(registro: RegistroDeContas, alem: string | null): EntradaDeConta | null {
  return maisRecente(registro.contas.filter((c) => c.id !== alem && c.resumo !== null)) ?? null;
}

/**
 * Como a caixa do main nomeia uma conta: "Nome (@handle)". O `handle` do núcleo já começa com
 * `@` (§5.1, `computeHandle`); prefixar de novo dava "Angel (@@hfhf-xs22)".
 */
export function nomeDaConta(c: EntradaDeConta | undefined): string {
  if (c === undefined || c.resumo === null) return 'conta sem identidade';
  return `${c.resumo.displayName} (${c.resumo.handle.replace(/^@?/, '@')})`;
}

/** O que o renderer vê: sem `removerPendente`, sem caminho. */
export function contasParaORenderer(registro: RegistroDeContas): {
  ativa: string;
  contas: Array<{ id: string; resumo: ResumoDaConta | null; ultimoUsoEm: number; ativa: boolean }>;
} {
  return {
    ativa: registro.ativa,
    contas: [...registro.contas]
      .sort((a, b) => a.criadaEm - b.criadaEm)
      .map((c) => ({ id: c.id, resumo: c.resumo, ultimoUsoEm: c.ultimoUsoEm, ativa: c.id === registro.ativa })),
  };
}

/**
 * §3.6 — o que fazer com a conta quando o núcleo dela sai. Só duas saídas removem a conta:
 *
 * - **o wipe concluiu** (`account.identity` com `null`): a identidade já foi apagada pelo
 *   núcleo (§18.6), e o diretório só tem o que sobrou — LOCK, logs, aceite;
 * - **a conta foi descartada vazia** ("Voltar" da 0.1) **e o núcleo confirmou que não havia
 *   identidade**, sem nenhum `account.identity` depois disso, e saiu limpo.
 *
 * Qualquer outra combinação mantém o diretório. Apagar uma conta com identidade é o único
 * erro aqui que não tem volta, então o caso duvidoso é sempre "não remove".
 */
export function decidirAoSairNucleo(s: {
  readonly codigo: number | null;
  readonly conta: string | null;
  readonly wipeConcluido: boolean;
  readonly descartarVazia: boolean;
  readonly identidadeNula: boolean;
}): { removerConta: string | null } {
  if (s.conta === null || !idDeContaValido(s.conta)) return { removerConta: null };
  if (s.wipeConcluido) return { removerConta: s.conta };
  if (s.descartarVazia && s.identidadeNula && s.codigo === 0) return { removerConta: s.conta };
  return { removerConta: null };
}

/**
 * §3.6 passo 4 — a porta IPC-R só vai a um documento quando o núcleo vivo é o da conta que
 * aquele documento declarou ao carregar. Sem esta regra, o documento recarregado na troca
 * podia receber a porta do núcleo antigo, que ainda drena — e gravar na conta errada.
 */
export function podeEntregarPorta(contaDoNucleo: string | null, contaDoDocumento: string | null): boolean {
  return contaDoNucleo !== null && contaDoNucleo === contaDoDocumento;
}
