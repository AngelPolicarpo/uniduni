import { channelName } from "../../lib/channelName";
import {
  SPEECH_MODE_DEFAULT_SECONDS,
  type Channel,
  type ChannelType,
  type Role,
  type SpeechMode,
} from "../../domain/types";

/** §13 — nome 1-32, tópico até 120. */
export const NAME_MAX = 32;
export const TOPIC_MAX = 120;

/** §8.6 (R-29) — faixa do turno do modo fila. */
export const QUEUE_TURN_MIN = 30;
export const QUEUE_TURN_MAX = 3600;

/**
 * §8.6 (emenda de 2026-12-01, B38) — faixa do limite de participantes. O teto é o de
 * representação (`u16`), não uma recomendação: a capacidade da malha de voz não foi medida
 * (§17.6, `BENCHMARK REQUIRED`), e por isso o formulário não sugere número nenhum.
 */
export const MAX_PARTICIPANTS_MIN = 1;
export const MAX_PARTICIPANTS_MAX = 65_535;

/** O canal como a lista o mostra: `#geral` no texto, `Sala de Estudos` na voz. */
export function rotuloDoCanal(channel: Pick<Channel, "type" | "name">): string {
  return channel.type === "text" ? `#${channel.name}` : channel.name;
}

/** Opção final do select de categoria, que abre o campo de nome inline. */
export const NEW_CATEGORY = "__new__";

export interface ChannelFormValue {
  type: ChannelType;
  name: string;
  topic: string;
  categoryId: string;
  newCategoryName: string;
  readOnly: boolean;
  /** Cargos que **podem** postar; o inverso vira `readOnlyForRoleIds` (§2). */
  canPostRoleIds: string[];
  /** §6.6 — só em canal de voz; quem transmite áudio. */
  speechMode: SpeechMode;
  /** §6.6 — duração do turno no modo fila, em segundos (30–3600). */
  queueTurnSeconds: number;
  /** §6.6 (B38) — só em canal de voz; o texto digitado, vazio = sem limite. */
  maxParticipants: string;
}

export interface ChannelFormErrors {
  name?: string;
  category?: string;
  queueTurnSeconds?: string;
  maxParticipants?: string;
  readOnly?: string;
}

/**
 * §13 — nome obrigatório, e em canal de texto ele não pode normalizar pra
 * vazio (o nome é o endereço do canal). Duplicidade é bloqueante dentro da
 * mesma comunidade, diferente do nome de comunidade, onde duplicar só avisa.
 * §8.6 — teto de 32 code points.
 */
export function validateChannelForm(
  value: ChannelFormValue,
  takenNames: string[],
): ChannelFormErrors {
  const errors: ChannelFormErrors = {};
  const resolved = channelName(value.type, value.name);
  const cpCount = Array.from(resolved).length;

  if (value.name.trim().length === 0)
    errors.name = "Digite um nome para o canal.";
  else if (resolved.length === 0)
    errors.name = "Use ao menos uma letra ou número.";
  else if (cpCount > 32)
    errors.name = "O nome pode ter no máximo 32 caracteres.";
  else if (takenNames.includes(resolved.toLowerCase()))
    errors.name =
      value.type === "text"
        ? `Já existe um canal #${resolved} nesta comunidade.`
        : `Já existe um canal ${resolved} nesta comunidade.`;

  if (
    value.categoryId === NEW_CATEGORY &&
    value.newCategoryName.trim().length === 0
  )
    errors.category = "Digite um nome para a categoria.";

  if (value.type === "voice" && value.speechMode === "queue") {
    const n = value.queueTurnSeconds;
    if (!Number.isInteger(n) || n < QUEUE_TURN_MIN || n > QUEUE_TURN_MAX)
      errors.queueTurnSeconds = `O turno vai de ${QUEUE_TURN_MIN} a ${QUEUE_TURN_MAX} segundos.`;
  }

  if (value.type === "voice" && limiteDoFormulario(value.maxParticipants) === undefined)
    errors.maxParticipants = "Use um número inteiro a partir de 1, ou deixe vazio para não ter limite.";

  if (somenteLeitura(value) && value.canPostRoleIds.length === 0) {
    errors.readOnly = "Selecione ao menos um cargo com permissão para postar.";
  }

  return errors;
}

/**
 * Complemento de §2: dada a lista de cargos e os ids de um lado, devolve os
 * ids do outro. É o que converte `canPostRoleIds` em `readOnlyForRoleIds` e
 * vice-versa. O conjunto é montado uma vez, em vez de a lista ser varrida por
 * cargo.
 */
export function roleIdsExcluding(
  roles: ReadonlyArray<{ id: string }>,
  excluded: readonly string[],
): string[] {
  const fora = new Set(excluded);
  return roles.filter((role) => !fora.has(role.id)).map((role) => role.id);
}

/** R-22 — só bloqueia mensagem, então só existe em canal de texto. */
export function somenteLeitura(value: Pick<ChannelFormValue, "type" | "readOnly">): boolean {
  return value.type === "text" && value.readOnly;
}

/**
 * Quem já vem marcado em "Quem pode postar". No canal aberto a lista do log é vazia, e lê-la ao
 * pé da letra marcava todos os cargos: ligar o somente-leitura não mudava nada e o "Salvar"
 * ficava desligado sem motivo. Ali valem os que moderam, como no canal novo.
 */
export function quemPodePostar(roles: readonly Role[], readOnlyIds: readonly string[] = []): string[] {
  if (readOnlyIds.length > 0) return roleIdsExcluding(roles, readOnlyIds);
  return roles
    .filter(
      (role) =>
        role.isFounder ||
        role.permissions.includes("manage_messages") ||
        role.permissions.includes("manage_community"),
    )
    .map((role) => role.id);
}

/** Mesmos ids, sem depender de ordem — usado para saber se o alvo mudou. */
export function sameRoleIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const conjunto = new Set(b);
  return a.every((id) => conjunto.has(id));
}

/**
 * §6.6 (B38) — o limite que o campo diz: `null` é "sem limite" (campo vazio), o número é o
 * limite, e `undefined` é entrada inválida.
 */
export function limiteDoFormulario(raw: string): number | null | undefined {
  const t = raw.trim();
  if (t === "") return null;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= MAX_PARTICIPANTS_MIN && n <= MAX_PARTICIPANTS_MAX ? n : undefined;
}

/** Algum erro que impede salvar. */
export function temErro(e: ChannelFormErrors): boolean {
  return Boolean(e.name || e.category || e.queueTurnSeconds || e.maxParticipants || e.readOnly);
}

/** Número de §6.6 que o formulário envia ao núcleo. */
export function speechModeNumber(mode: SpeechMode): number {
  return mode === "queue" ? 1 : mode === "admins" ? 2 : 0;
}

export function speechModeLabel(mode: SpeechMode): string {
  switch (mode) {
    case "queue":
      return "Fila (karaokê)";
    case "admins":
      return "Apenas administradores";
    default:
      return "Fala livre";
  }
}

export const SPEECH_MODE_OPTIONS: Array<{ value: SpeechMode; label: string }> = (
  ["free", "queue", "admins"] as const
).map((value) => ({ value, label: speechModeLabel(value) }));

/** Default do formulário para a duração do turno. */
export const QUEUE_TURN_DEFAULT = SPEECH_MODE_DEFAULT_SECONDS;
