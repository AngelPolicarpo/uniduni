/**
 * Formatação de data, hora e tamanho de arquivo — textos de interface em
 * português (§0), sempre em pt-BR.
 *
 * A transcrição de §2 fixa o formato dos carimbos de mensagem ("hoje 09:14"),
 * então é ele que sai daqui, não o padrão do `Intl`.
 */

/** Agrupamento de mensagens consecutivas do mesmo autor (§9, 2.1). */
export const MESSAGE_GROUP_WINDOW_MS = 5 * 60 * 1000;

const clock = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
});

/** §5.10 usa mês abreviado, não dd/mm, em carimbo de mensagem. O `Intl` escreveria "12 de mar.". */
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "12 mar"; "12 mar 2025" quando o ano é outro. */
function diaCurto(date: Date, now: Date): string {
  const dia = `${date.getDate()} ${MESES[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? dia : `${dia} ${date.getFullYear()}`;
}

/** "quinta, 12 de março" — separador de dia; o CSS aplica as maiúsculas. */
const weekdayDate = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "numeric",
  month: "long",
});

const longDate = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Quantos dias separam `date` de hoje (0 = hoje, 1 = ontem). */
function daysFromToday(date: Date, now: Date): number {
  const oneDay = 24 * 60 * 60 * 1000;
  return Math.round((startOfDay(now) - startOfDay(date)) / oneDay);
}

export function isSameDay(a: Date, b: Date): boolean {
  return startOfDay(a) === startOfDay(b);
}

/** "09:14" — hora isolada, usada na medianiz das mensagens agrupadas. */
export function formatClock(date: Date): string {
  return clock.format(date);
}

/** Separador de data da lista de mensagens (§6): "Hoje", "Ontem", ou a data. */
export function formatDaySeparator(date: Date, now = new Date()): string {
  const days = daysFromToday(date, now);
  if (days === 0) return "Hoje";
  if (days === 1) return "Ontem";
  // Dia da semana ajuda a situar a conversa; o ano só entra quando muda.
  if (date.getFullYear() === now.getFullYear()) return weekdayDate.format(date);
  return longDate.format(date);
}

/** Carimbo ao lado do autor (§5.10): "hoje 09:14", "ontem 09:14", "12 mar 09:14", "12 mar 2025 09:14". */
export function formatMessageTimestamp(date: Date, now = new Date()): string {
  const days = daysFromToday(date, now);
  if (days === 0) return `hoje ${clock.format(date)}`;
  if (days === 1) return `ontem ${clock.format(date)}`;
  return `${diaCurto(date, now)} ${clock.format(date)}`;
}

/** Até quando algo vale: "22:40" hoje, "24 dez às 22:40" em outro dia. */
export function formatAte(date: Date, now = new Date()): string {
  return isSameDay(date, now) ? clock.format(date) : `${diaCurto(date, now)} às ${clock.format(date)}`;
}

/**
 * §5.10 — relógio de quem envia adiantado.
 *
 * Cada réplica carimba a mensagem com o próprio relógio, então nada impede um
 * carimbo no futuro. Exibir "amanhã 09:14" no topo da lista seria pior que
 * inútil: a mensagem pularia a ordenação e pareceria bug. Quem está adiantado
 * é normalizado para o instante de chegada, com aviso no `title`.
 */
export const CLOCK_SKEW_TOLERANCE_MS = 60 * 1000;

export function isClockAhead(date: Date, now = new Date()): boolean {
  return date.getTime() - now.getTime() > CLOCK_SKEW_TOLERANCE_MS;
}

/** A data a exibir: a original, ou agora quando o relógio veio adiantado. */
export function displayDate(date: Date, now = new Date()): Date {
  return isClockAhead(date, now) ? now : date;
}

export const CLOCK_AHEAD_HINT = "O relógio de quem enviou está adiantado";

/** Data completa para o `title` do carimbo: "12 de março de 2026 às 09:14". */
export function formatFullTimestamp(date: Date): string {
  return `${longDate.format(date)} às ${clock.format(date)}`;
}

/** Data sozinha, sempre com o ano (§5.10): "12 mar 2025". */
export function formatDate(date: Date): string {
  return `${date.getDate()} ${MESES[date.getMonth()]} ${date.getFullYear()}`;
}

function decimals(value: number, digits: number): string {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/**
 * Tamanho de arquivo em unidades decimais — §2 descreve o anexo de
 * 1.240.000.000 bytes como "1.24 GB", que só fecha em base 1000.
 */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1e9) return `${decimals(bytes / 1e9, 2)} GB`;
  if (bytes >= 1e6) return `${decimals(bytes / 1e6, 1)} MB`;
  if (bytes >= 1e3) return `${decimals(bytes / 1e3, 0)} KB`;
  return `${bytes} B`;
}

/** Marcas de direção: invertem o que vem depois delas, e "fotogpj.exe" aparece "fotoexe.jpg". */
const MARCAS_DE_DIRECAO = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * §18 — nome de arquivo longo trunca no meio, com a extensão à vista. Devolve o começo, que
 * encolhe com reticências, e o fim, que fica inteiro (vazio quando o nome é curto).
 */
export function partirNomeDeArquivo(nome: string): [inicio: string, fim: string] {
  const letras = Array.from(nome.replace(MARCAS_DE_DIRECAO, ""));
  const ponto = letras.lastIndexOf(".");
  const extensao = letras.length - ponto <= 10 ? letras.length - ponto : 0;
  const fim = 6 + extensao;
  if (letras.length <= fim * 2) return [letras.join(""), ""];
  return [letras.slice(0, -fim).join(""), letras.slice(-fim).join("")];
}

/**
 * Contagem regressiva de timeout ativo (§5.10, §10 3.3): "12min 30s".
 * Abaixo de um minuto some o componente de minutos, para não piscar "0min".
 */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes === 0) return `${seconds}s`;
  return `${minutes}min ${String(seconds).padStart(2, "0")}s`;
}

/**
 * Carimbo relativo do log de auditoria (§10, 3.3): "há 2 dias", "há 3
 * semanas". Feed de eventos se lê por distância, não por data exata.
 */
export function formatRelativeTime(iso: string, now = new Date()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "agora mesmo";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `há ${days} ${days === 1 ? "dia" : "dias"}`;
  const weeks = Math.round(days / 7);
  if (weeks < 5) return `há ${weeks} ${weeks === 1 ? "semana" : "semanas"}`;
  const months = Math.round(days / 30);
  // §5.10: além de ~1 ano o relativo perde utilidade e vira data absoluta.
  if (months >= 12) return `em ${longDate.format(new Date(iso))}`;
  return `há ${months} ${months === 1 ? "mês" : "meses"}`;
}

/**
 * Prazo do que vence no futuro (§10, 3.1b — a expiração na lista de convites): "em 7 dias",
 * "em 5 h". `formatRelativeTime` é para o que JÁ passou e prende o futuro em zero, e era com
 * ela que todo convite com prazo aparecia "expira agora mesmo". Os dias vão até 44 para que
 * as escolhas do formulário (1, 7 e 30 dias) voltem com o número que a pessoa escolheu.
 * `null` quando o prazo já venceu: quem chama decide o texto do vencido.
 */
export function formatTimeUntil(iso: string, now = new Date()): string | null {
  const seconds = Math.round((new Date(iso).getTime() - now.getTime()) / 1000);
  if (seconds <= 0) return null;
  if (seconds < 60) return "em menos de 1 min";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `em ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `em ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 45) return `em ${days} ${days === 1 ? "dia" : "dias"}`;
  const months = Math.round(days / 30);
  if (months < 12) return `em ${months} ${months === 1 ? "mês" : "meses"}`;
  return `em ${longDate.format(new Date(iso))}`;
}

/** "1 menção pendente" / "3 menções pendentes" — o badge de menção (§6) dito em voz e no tooltip. */
export function mencoesPendentes(n: number): string {
  return n === 1 ? "1 menção pendente" : `${n} menções pendentes`;
}

/**
 * A data da última mensagem na lista de conversas (U-33), que tem uma coluna estreita ao lado
 * do nome: hoje a hora, "ontem", e depois o dia ("12 mar"; com o ano quando é outro).
 */
export function formatListTimestamp(date: Date, now = new Date()): string {
  const days = daysFromToday(date, now);
  if (days <= 0) return clock.format(date);
  if (days === 1) return "ontem";
  return diaCurto(date, now);
}
