/**
 * §3.6/U-35 (emenda de 2026-12-08) — as contas deste computador, como o main as lista.
 *
 * O renderer nunca guarda o registro: pergunta ao main (`contas.listar`) e relê quando ele
 * avisa que algo mudou (`contas-mudaram`). Sem a ponte de contas — navegador, harness, shell
 * anterior — a lista é `null` e nada de U-35 aparece.
 */
import { create } from "zustand";
import type { ContaNoComputador, PonteDeContas } from "../../ipc/bridge";

export const TEXTO_UMA_CONTA_ABERTA =
  "Só uma conta fica aberta por vez. As outras ficam offline: as comunidades que elas hospedam ficam sem host, as mensagens diretas para elas não são entregues enquanto estiverem fechadas, e o prazo de sucessão das comunidades delas continua correndo.";

export const TEXTO_MESMO_ENDERECO =
  "As contas deste computador usam o mesmo endereço de rede: quem conhece as duas chaves pode perceber que são do mesmo computador.";

/** U-35 — a remoção de uma conta que hospeda. */
export function textoDaRemocaoQueHospeda(n: number): string {
  return n === 1
    ? "A comunidade que esta conta hospeda deixa de existir para todos, a não ser que alguém assuma por sucessão ou que você restaure um backup."
    : `As ${n} comunidades que esta conta hospeda deixam de existir para todos, a não ser que alguém assuma por sucessão ou que você restaure um backup.`;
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
