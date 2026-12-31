/**
 * §3.6/U-35 (emenda de 2026-12-08) — o que o renderer guarda no `localStorage`, separado por
 * conta.
 *
 * Cada store persistida declara quais campos são **da máquina** (dispositivos, volumes,
 * processamento de voz, push-to-talk, mudo, ensurdecer — a lista de U-35) e o resto é **da
 * conta**. Os da máquina ficam na chave de sempre, `<nome>`; os da conta, em `<nome>@<id>`.
 * Assim a conta B nunca lê o espelho de comunidades nem os nomes de contato da conta A, e o
 * microfone escolhido continua o mesmo depois da troca.
 *
 * **Síncrono de propósito.** O `persist` hidrata na criação da store, antes do primeiro
 * render; um armazenamento assíncrono deixaria a primeira tela desenhar o estado vazio. A
 * conta deste documento é fixa enquanto ele viver — trocar de conta recarrega o documento
 * (§3.6 passo 5) —, então ela é lida uma vez e nunca muda por baixo de uma store.
 *
 * **Migração.** Antes desta emenda a chave `<nome>` guardava o estado inteiro. Na primeira
 * leitura da conta `padrao`, o que nela é da conta muda para `<nome>@padrao` e a chave
 * antiga fica só com o que é da máquina. Outra conta nunca herda o legado: ele é da `padrao`.
 */
import type { PersistStorage, StorageValue } from "zustand/middleware";
import type { AjudaNasChamadas } from "../ipc/dto";

import { podarBases, removerBase } from "./arquivoLocal";

export const CONTA_PADRAO = "padrao";
const PREFIXO = "comunidade-p2p:";
const CHAVE_DA_HERANCA = `${PREFIXO}heranca-da-conta-nova`;

/** O `localStorage`, ou nada (testes em ambiente `node`, contexto sem armazenamento). */
function armazenamento(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** A conta deste documento, como o preload a recebeu do main; sem ponte, `padrao`. */
export function contaDoDocumento(): string {
  const conta = typeof window === "undefined" ? undefined : window.electron?.contaAtiva;
  return typeof conta === "string" && conta.length > 0 ? conta : CONTA_PADRAO;
}

function ler<S>(ls: Storage, chave: string): StorageValue<Partial<S>> | null {
  const bruto = ls.getItem(chave);
  if (bruto === null) return null;
  try {
    const v = JSON.parse(bruto) as StorageValue<Partial<S>> | null;
    return v !== null && typeof v === "object" && v.state !== null && typeof v.state === "object" ? v : null;
  } catch {
    return null;
  }
}

function separar<S extends object>(estado: Partial<S>, globais: ReadonlySet<string>): { daMaquina: Partial<S>; daConta: Partial<S> } {
  const daMaquina: Record<string, unknown> = {};
  const daConta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(estado)) (globais.has(k) ? daMaquina : daConta)[k] = v;
  return { daMaquina: daMaquina as Partial<S>, daConta: daConta as Partial<S> };
}

/**
 * O `storage` de um `persist` separado por conta. `globais` são os campos da máquina; uma
 * lista vazia põe a store inteira na conta (e a chave sem sufixo deixa de existir).
 */
export function armazenamentoPorConta<S extends object>(opcoes: {
  globais: readonly (keyof S & string)[];
  conta?: () => string;
  ls?: () => Storage | null;
}): PersistStorage<S> {
  const globais = new Set<string>(opcoes.globais);
  const obterLs = opcoes.ls ?? armazenamento;
  let contaFixa: string | null = null;
  const conta = (): string => (contaFixa ??= (opcoes.conta ?? contaDoDocumento)());
  const daConta = (nome: string): string => `${nome}@${conta()}`;

  const gravar = (ls: Storage, chave: string, valor: StorageValue<unknown>): void => {
    try {
      ls.setItem(chave, JSON.stringify(valor));
    } catch {
      // Cota cheia ou armazenamento recusado: o estado continua na memória desta sessão.
    }
  };

  return {
    getItem(nome) {
      const ls = obterLs();
      if (ls === null) return null;
      const maquina = ler<S>(ls, nome);
      let propria = ler<S>(ls, daConta(nome));
      const legado = maquina === null ? null : separar(maquina.state, globais);
      const temLegado = legado !== null && Object.keys(legado.daConta).length > 0;
      if (temLegado && conta() === CONTA_PADRAO) {
        // A chave sem sufixo ainda tem campos da conta: é o formato de antes da emenda, e o
        // legado é da `padrao`. Só ela o migra e só ela limpa a chave antiga — outra conta que
        // leia primeiro apenas o ignora, sem apagar o que é da `padrao`.
        if (propria === null) {
          propria = { state: legado.daConta, version: maquina!.version };
          gravar(ls, daConta(nome), propria);
        }
        if (globais.size === 0) ls.removeItem(nome);
        else gravar(ls, nome, { state: legado.daMaquina, version: maquina!.version });
      }
      if (maquina === null && propria === null) return null;
      const estado = {
        ...(legado?.daMaquina ?? {}),
        ...(propria === null ? {} : separar(propria.state, globais).daConta),
      } as S;
      return { state: estado, version: propria?.version ?? maquina?.version ?? 0 };
    },
    setItem(nome, valor) {
      const ls = obterLs();
      if (ls === null) return;
      const { daMaquina, daConta: proprio } = separar(valor.state as Partial<S>, globais);
      if (globais.size > 0) gravar(ls, nome, { state: daMaquina, version: valor.version });
      if (Object.keys(proprio).length > 0) gravar(ls, daConta(nome), { state: proprio, version: valor.version });
    },
    removeItem(nome) {
      // Só a parte da conta: o que é da máquina não é de nenhuma conta para apagar.
      obterLs()?.removeItem(daConta(nome));
    },
  };
}

/** A store de preferências já guardou a parte da máquina (U-35) neste computador? */
export function preferenciasDaMaquinaGuardadas(ls: Storage | null = armazenamento()): boolean {
  try {
    return ls?.getItem(`${PREFIXO}settings`) != null;
  } catch {
    return false;
  }
}

/** As chaves `comunidade-p2p:*@<conta>` do armazenamento, com a conta de cada uma. */
function chavesPorConta(ls: Storage): Array<{ chave: string; conta: string }> {
  const achadas: Array<{ chave: string; conta: string }> = [];
  for (let i = 0; i < ls.length; i++) {
    const chave = ls.key(i);
    if (chave === null || !chave.startsWith(PREFIXO)) continue;
    const arroba = chave.lastIndexOf("@");
    if (arroba > PREFIXO.length) achadas.push({ chave, conta: chave.slice(arroba + 1) });
  }
  return achadas;
}

/** U-35 "Remover esta conta" — apaga o que o renderer guardava da conta. */
export function esquecerConta(conta: string, ls: Storage | null = armazenamento()): void {
  removerBase(conta);
  if (ls === null) return;
  for (const { chave } of chavesPorConta(ls).filter((c) => c.conta === conta)) ls.removeItem(chave);
}

/**
 * A rede de segurança de `esquecerConta`: uma escrita tardia da store depois do wipe recria a
 * chave da conta removida. No boot, com a lista do main em mãos, o que é de conta que não
 * existe mais sai. Nunca roda sem a lista — sem ela, não se sabe o que é órfão.
 */
export function podarContasAusentes(existentes: readonly string[], ls: Storage | null = armazenamento()): number {
  podarBases(existentes);
  if (ls === null || existentes.length === 0) return 0;
  const vivas = new Set(existentes);
  const orfas = chavesPorConta(ls).filter((c) => !vivas.has(c.conta));
  for (const { chave } of orfas) ls.removeItem(chave);
  return orfas.length;
}

/**
 * U-35 — a conta nova herda da conta de onde foi criada as escolhas da aba Rede: o STUN de
 * terceiro e a ajuda nas chamadas falam da internet deste computador, e quem as desligou numa
 * conta não espera vê-las ligadas na outra. A herança é
 * gravada antes de "Adicionar conta" e consumida uma vez, pela conta nova, na primeira
 * sincronização com identidade; trocar ou voltar a descarta.
 */
export interface HerancaDaContaNova {
  stunDeTerceiro: boolean;
  ajudaNasChamadas?: AjudaNasChamadas;
}

const AJUDAS: ReadonlySet<unknown> = new Set<AjudaNasChamadas>(["sala", "sempre", "nunca"]);

export function guardarHerancaDaContaNova(h: HerancaDaContaNova, ls: Storage | null = armazenamento()): void {
  try {
    ls?.setItem(CHAVE_DA_HERANCA, JSON.stringify(h));
  } catch {}
}

export function lerHerancaDaContaNova(ls: Storage | null = armazenamento()): HerancaDaContaNova | null {
  try {
    const bruto = ls?.getItem(CHAVE_DA_HERANCA);
    if (bruto == null) return null;
    const v = JSON.parse(bruto) as { stunDeTerceiro?: unknown; ajudaNasChamadas?: unknown } | null;
    if (v === null || typeof v.stunDeTerceiro !== "boolean") return null;
    return {
      stunDeTerceiro: v.stunDeTerceiro,
      ...(AJUDAS.has(v.ajudaNasChamadas) ? { ajudaNasChamadas: v.ajudaNasChamadas as AjudaNasChamadas } : {}),
    };
  } catch {
    return null;
  }
}

export function esquecerHerancaDaContaNova(ls: Storage | null = armazenamento()): void {
  try {
    ls?.removeItem(CHAVE_DA_HERANCA);
  } catch {}
}
