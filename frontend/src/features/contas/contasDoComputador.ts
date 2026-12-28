/**
 * §3.6/U-35 (emenda de 2026-12-08) — as contas deste computador, como o main as lista.
 *
 * O renderer nunca guarda o registro: pergunta ao main (`contas.listar`) e relê quando ele
 * avisa que algo mudou (`contas-mudaram`). Sem a ponte de contas — navegador, harness, shell
 * anterior — a lista é `null` e nada de U-35 aparece.
 */
import { create } from "zustand";
import type { ContaNoComputador, PonteDeContas } from "../../ipc/bridge";

/** L-30 — a consequência; que só uma abre por vez a seção já diz, sempre à vista. */
export const TEXTO_CONTAS_FECHADAS =
  "O que acontece nas comunidades delas, e as mensagens diretas que elas recebem, chegam quando você abrir a conta.";

export const TEXTO_MESMO_ENDERECO =
  "As contas deste computador usam o mesmo endereço de rede: quem conhece as duas chaves pode perceber que são do mesmo computador.";

/** U-35 — remover a conta apaga de vez as comunidades em que não há mais ninguém: o backup não leva o conteúdo. */
export function textoDasComunidadesSoMinhas(n: number): string {
  return n === 1
    ? "Você é a única pessoa em 1 comunidade. O que há nela só existe neste computador e não volta, nem com um backup."
    : `Você é a única pessoa em ${n} comunidades. O que há nelas só existe neste computador e não volta, nem com um backup.`;
}

export function ponteDeContas(): PonteDeContas | null {
  return typeof window === "undefined" ? null : (window.electron?.contas ?? null);
}

/** "Nome (@handle)", ou o que se sabe de uma conta que ainda não informou o resumo. */
export function nomeDaConta(c: ContaNoComputador | undefined): string {
  if (c === undefined || c.resumo === null) return "Conta sem identidade";
  return c.resumo.displayName;
}

interface ContasDoComputador {
  lista: ContaNoComputador[] | null;
  carregar(): Promise<void>;
}

let ouvindo = false;

export const useContasDoComputador = create<ContasDoComputador>((set, get) => ({
  lista: null,
  async carregar() {
    const ponte = ponteDeContas();
    if (ponte === null) return;
    if (!ouvindo && window.electron !== undefined) {
      ouvindo = true;
      window.electron.on("contas-mudaram", () => void get().carregar());
    }
    try {
      const r = await ponte.listar();
      set({ lista: r.contas });
    } catch {
      // Sem resposta do main a lista fica como estava: nada é inventado.
    }
  },
}));

/** A conta deste documento na lista, quando a lista já chegou. */
export function contaAberta(lista: ContaNoComputador[] | null): ContaNoComputador | undefined {
  return lista?.find((c) => c.ativa);
}

/** As contas com identidade além da aberta, da usada mais recentemente para a mais antiga. */
export function outrasContas(lista: ContaNoComputador[] | null): ContaNoComputador[] {
  return (lista ?? []).filter((c) => !c.ativa && c.resumo !== null).sort((a, b) => b.ultimoUsoEm - a.ultimoUsoEm);
}
