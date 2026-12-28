/**
 * O que restou do dataset de referência de §2 da spec de UX/UI.
 *
 * As fixtures foram embora quando as telas passaram a ler da IPC-R (ver o comentário em
 * `store/communityStore.ts`): comunidades, canais, membros, mensagens, convites e log de
 * moderação vinham daqui e hoje vêm do núcleo. O que sobrou não é dado de exemplo:
 *
 *   - `PERMISSION_GROUPS`  — o catálogo de permissões de §10, 3.2, que o editor de cargos
 *                            desenha;
 *   - `normalizeInviteCode`— a leitura tolerante do código colado.
 */
import type { Permission } from "../domain/types";

/* ─── Catálogo de permissões (§10, 3.2) ──────────────────────────── */

export const PERMISSION_GROUPS: {
  id: "general" | "text" | "voice" | "moderation";
  label: string;
  permissions: { id: Permission; label: string }[];
}[] = [
  {
    id: "general",
    label: "Geral",
    permissions: [
      { id: "manage_community", label: "Gerenciar comunidade" },
      { id: "manage_channels", label: "Gerenciar canais" },
      { id: "view_audit_log", label: "Ver log de auditoria" },
    ],
  },
  {
    id: "text",
    label: "Texto",
    permissions: [
      { id: "send_messages", label: "Enviar mensagens" },
      { id: "attach_files", label: "Anexar arquivos" },
      { id: "add_reactions", label: "Adicionar reações" },
      { id: "mention_everyone", label: "Mencionar @everyone" },
      { id: "pin_messages", label: "Fixar mensagens" },
      { id: "manage_messages", label: "Gerenciar mensagens" },
    ],
  },
  {
    id: "voice",
    label: "Voz",
    permissions: [
      { id: "voice_speak", label: "Falar" },
      { id: "voice_mute_others", label: "Silenciar outros" },
      { id: "voice_share_screen", label: "Compartilhar tela" },
    ],
  },
  {
    id: "moderation",
    label: "Moderação",
    permissions: [
      { id: "create_invite", label: "Convidar pessoas" },
      { id: "kick_members", label: "Expulsar" },
      { id: "ban_members", label: "Banir" },
      { id: "timeout_members", label: "Aplicar timeout" },
      { id: "manage_roles", label: "Gerenciar cargos" },
    ],
  },
];

/* ─── Convites (§2, §7 0.3) ──────────────────────────────────────── */

/**
 * O link de convite que se copia — a forma que o sistema operacional **abre** (§3.5).
 *
 * Uma string só serve os dois caminhos: o handler de §3.5 a abre, e o campo "cole um link ou
 * código" de 0.3 a aceita (a normalização pega tudo depois da última `/`). Os hífens de
 * exibição saem.
 */
export function linkDeConvite(code: string): string {
  return `uniduni://join/${normalizeInviteCode(code) ?? code}`;
}

/** §12.1 — Base32 Crockford, sem `I`, `L`, `O` e `U`. */
const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** §12.1 — `I` e `L` valem `1`, `O` vale `0`. Caixa é irrelevante. */
const CROCKFORD_ALIAS = new Map([
  ["I", "1"],
  ["L", "1"],
  ["O", "0"],
]);
/** §12.1 — 16 letras do segredo e 8 que dizem de qual comunidade ele é, que podem faltar. */
const TAMANHOS = new Set([16, 24]);

/**
 * A gramática de `codeOrLink` de §15.4, do lado da interface.
 *
 * **Devolve `null` quando o que foi colado não é um código.** É a mesma normalização de
 * `core/src/l2/invites`: tudo depois da última `/` (que cobre `https://…/invite/…` e
 * `uniduni://join/…`), `-` e espaço ignorados, caixa alta, aliases, e então o comprimento e
 * o alfabeto conferidos. O núcleo continua sendo quem decide — aqui a conta serve para a tela
 * não guardar lixo achando que guardou convite.
 */
export function normalizeInviteCode(raw: string): string | null {
  let s = raw.trim();
  const barra = s.lastIndexOf("/");
  if (barra !== -1) s = s.slice(barra + 1);

  let limpo = "";
  for (const ch of s) {
    if (ch === "-" || ch === " " || ch === "\t" || ch === "\n") continue;
    const alto = ch.toUpperCase();
    limpo += CROCKFORD_ALIAS.get(alto) ?? alto;
  }
  if (!TAMANHOS.has(limpo.length)) return null;
  for (const ch of limpo) if (!CROCKFORD_ALPHABET.includes(ch)) return null;
  return limpo;
}
