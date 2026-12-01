// `backend-v2.md` §11.4 (fecha `DS-29`) — o aviso acionável da interface do host quando o
// relógio desta máquina está atrás do último carimbo do log. Puro, para que o teste prove
// a frase sem montar a tela.

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** O atraso por extenso, na maior unidade inteira: "3 horas", "1 dia", "12 minutos". */
export function atrasoPorExtenso(ms: number): string {
  const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
  if (ms >= DIA) return plural(Math.floor(ms / DIA), "dia", "dias");
  if (ms >= HORA) return plural(Math.floor(ms / HORA), "hora", "horas");
  return plural(Math.max(1, Math.floor(ms / MINUTO)), "minuto", "minutos");
}

/**
 * O que aconteceu, o que o app já fez (R-1: carimba com o horário do último registro, sem
 * recusar nada) e o que a pessoa faz. Sem a terceira parte o aviso não seria acionável.
 */
export function textoDoRelogioAtrasado(nomeDaComunidade: string, atrasoMs: number): string {
  return (
    `O relógio deste computador está ${atrasoPorExtenso(atrasoMs)} atrás do último registro de ${nomeDaComunidade}. ` +
    "A comunidade continua aceitando mensagens, carimbadas com o horário do último registro até o relógio alcançá-lo. " +
    "Acerte a data e a hora do sistema."
  );
}
