// `backend-v2.md` §11.4 — o aviso de que o relógio deste computador está errado. Puro, para que o
// teste prove a frase sem montar a tela.

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** A diferença por extenso, na maior unidade inteira: "3 horas", "1 dia", "12 minutos". */
export function diferencaPorExtenso(ms: number): string {
  const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
  if (ms >= DIA) return plural(Math.floor(ms / DIA), "dia", "dias");
  if (ms >= HORA) return plural(Math.floor(ms / HORA), "hora", "horas");
  return plural(Math.max(1, Math.floor(ms / MINUTO)), "minuto", "minutos");
}

/**
 * O que aconteceu, o que o app já fez e o que a pessoa faz. Sem a terceira parte o aviso não seria
 * acionável. `skewMs` positivo é adiantado.
 */
export function textoDoRelogio(skewMs: number): string {
  return (
    `O relógio deste computador está ${diferencaPorExtenso(Math.abs(skewMs))} ${skewMs > 0 ? "adiantado" : "atrasado"}. ` +
    "O Uniduni desconta a diferença no que você escreve. " +
    "Acerte a data e a hora do sistema para os horários aparecerem certos."
  );
}
