import { create } from "zustand";
import { formatAte } from "../lib/format";

/** Eu, em timeout numa comunidade: até quando, e o que quem aplicou escreveu. */
export interface MeuTimeout {
  ate: number;
  motivo?: string | undefined;
}

/** O `setTimeout` não conta o tempo com o computador suspenso: o prazo é conferido de novo a cada tanto. */
const CONFERIR_MS = 30_000;

const useTimeouts = create<Record<string, MeuTimeout>>()(() => ({}));
let relogio: ReturnType<typeof setTimeout> | undefined;

/**
 * Guarda o que `query.selfModeration` respondeu. O núcleo só esquece um timeout vencido quando chega
 * registro novo no log: quem o encerra na tela é o relógio daqui (`backend-v2.md` §6.12), um só para
 * o canal, a thread e cada linha de mensagem.
 */
export function definirMeuTimeout(communityId: string, timeout: MeuTimeout | null): void {
  const outros = { ...useTimeouts.getState() };
  delete outros[communityId];
  guardarVigentes(timeout === null ? outros : { ...outros, [communityId]: timeout });
}

function guardarVigentes(todos: Record<string, MeuTimeout>): void {
  clearTimeout(relogio);
  const agora = Date.now();
  const vigentes = Object.entries(todos).filter(([, t]) => t.ate > agora);
  useTimeouts.setState(Object.fromEntries(vigentes), true);
  if (vigentes.length === 0) return;
  const falta = Math.min(...vigentes.map(([, t]) => t.ate)) - agora;
  relogio = setTimeout(() => guardarVigentes(useTimeouts.getState()), Math.min(falta, CONFERIR_MS));
}

/** O meu timeout nesta comunidade, enquanto vale. Em timeout o `fold` recusa tudo, menos sair dela. */
export function useMeuTimeout(communityId: string): MeuTimeout | null {
  return useTimeouts((todos) => todos[communityId] ?? null);
}

/** A frase do que o timeout desliga: a mesma na caixa, nos botões e no menu. */
export function textoDoTimeout(timeout: MeuTimeout): string {
  return `Você está em timeout até ${formatAte(new Date(timeout.ate))}`;
}
