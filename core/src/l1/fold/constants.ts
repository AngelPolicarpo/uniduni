// Constantes de protocolo aplicadas pelo `fold` — §27.1, §26.2, §8.6, §6.4.2, §6.6.
//
// §1.5 e §27.1: **nada aqui é configurável**. Se um número decide se uma op tem efeito, ele
// é constante de protocolo; se decide como esta instalação usa recursos locais, é §27.2 e
// mora em `config` (L0), que §4 proíbe de expor qualquer valor ao `fold`.
//
// §27.1 diz que as constantes "ficam num módulo `protocol/constants.ts`". §4 não tem módulo
// `protocol`, e a fronteira de camadas é por diretório de módulo da tabela de §4 — então
// cada constante mora no módulo de §4 que a aplica: as de `rank` em `permissions` (que
// ordena) e estas no `fold` (que decide). Uma constante nunca é transcrita duas vezes.

const KiB = 1024;
const MiB = 1024 * KiB;
const SEGUNDO = 1000;
const MINUTO = 60 * SEGUNDO;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

// ─── Relógio (§27.1, R-2, §6.7) ─────────────────────────────────────────────────────────

/** Estágio 7 / R-2: `|op.ts − hostTsEfetivo|` acima disto é `E_CLOCK_UNREASONABLE`. */
export const CLOCK_ACCEPT_MS = 24 * HORA;

/** §6.7: acima disto a mensagem é marcada `clockSkewed`. Não recusa nada. */
export const CLOCK_SKEW_MS = 60 * SEGUNDO;

// ─── Cotas (§27.1, R-15) ────────────────────────────────────────────────────────────────

/**
 * §13.8, emenda de 2026-09-04 (`opVersion = 3`): **não há teto de produto por arquivo.** O
 * que sobra é o teto de representação — `sizeBytes` viaja como `u64` no fio (§7.2.1) mas é
 * `number` no tipo, então acima de 2^53−1 o valor deixa de fazer round-trip e o estágio 13
 * perderia a totalidade que §8.2 exige. Por isso a checagem continua existindo: ela guarda a
 * faixa do codec, não uma política. `E_ATTACHMENT_TOO_LARGE` só é alcançável por registro
 * forjado — nenhum arquivo de disco chega perto.
 */
export const ATTACHMENT_MAX_BYTES = Number.MAX_SAFE_INTEGER;

/**
 * `ATTACHMENT_QUOTA_PER_MEMBER` (R-14, 5 GiB por comunidade) **foi removida** na emenda de
 * 2026-09-04. Ela nasceu supondo que o anexo era empurrado para todas as réplicas; depois de
 * `F-03` (§13.1: o host nunca recebe os bytes), do sparse por faixa (§13.4) e do download só
 * por clique, o custo já recai sobre quem envia e sobre quem escolheu baixar. O lado de
 * `T-09` que continua sendo defesa real — volume de texto, que o log replica integral e sem
 * escolha — é de R-15, logo abaixo. `member.storageUsedBytes` **continua projetado**: virou
 * medidor de uso, não fronteira.
 */

/** R-15: a janela é sobre `seq`, **não** sobre tempo — o `fold` não lê relógio. */
export const QUOTA_WINDOW_SEQS = 10_000;
export const QUOTA_OPS_PER_WINDOW = 2_000;
export const QUOTA_BYTES_PER_WINDOW = 64 * MiB;

// ─── Tamanho de registro (§27.1, §8.6, estágios 0 e 13) ─────────────────────────────────

/** Teto do registro **sem** anexo, conferido no estágio 13 — depois do decode revelar. */
export const MAX_ENVELOPE_BYTES = 32 * KiB;

/** Teto absoluto, conferido no **estágio 0**, antes de qualquer decode ou Ed25519. */
export const MAX_ENVELOPE_BYTES_ATTACHMENT = 64 * KiB;

/**
 * §7.2 regra 5 (emenda de 2026-11-30, B72) — quantos `kind` e quantas versões desconhecidas
 * distintas a comunidade lembra para o payload de `community.partialInterpretation`.
 *
 * O mesmo teto da conversa direta (`DM_MAX_UNKNOWN_TAGS`), pela mesma razão: as listas são
 * diagnóstico — quem bloqueia a escrita local é o booleano `partialInterpretation`, e ele não
 * tem teto —, e um log que acumulasse valores distintos faria o `DecisionState` crescer sem
 * limite. Guardar os primeiros 8 distintos é determinístico e basta para dizer o que esta
 * réplica não soube ler.
 */
export const MAX_UNKNOWN_TAGS = 8;

// ─── Cardinalidade (§26.2, R-26) ────────────────────────────────────────────────────────

export const MAX_CHANNELS = 500;
export const MAX_CATEGORIES = 50;
export const MAX_ROLES = 100;
export const MAX_ROLES_PER_MEMBER = 24;
export const MAX_ACTIVE_INVITES = 50;
export const MAX_REACTION_EMOJIS = 20;
export const MAX_MENTIONS = 64;
export const MAX_ATTACHMENTS_PER_MESSAGE = 1;
export const MAX_LINKS_PER_MESSAGE = 8;
export const MAX_SUCCESSORS = 5;

// ─── Sucessão e relay (§27.1, R-18, R-19) ───────────────────────────────────────────────

export const HOST_INACTIVITY_MS = 30 * DIA;
export const RELAY_TTL_MS = 24 * HORA;

// ─── Mídia (§17, §27.1) ─────────────────────────────────────────────────────────────────

/**
 * §17.4: validade do ticket de mídia emitido pelo host. O ticket é renovado por
 * `media.ticketRenew` (§26.2); expiração sem renovação encerra a sessão no pior caso —
 * é o que faz ban alcançar mídia mesmo com `voice.revoked` suprimido (`T-32`).
 *
 * Aplicada pelo `voiceCoordinator` (emissor/verificador), que a recebe por injeção:
 * §4 não declara `fold` nas dependências dele. Os controles TURN são §27.2 e moram em
 * `config` (L0) — ver cabeçalho acima.
 */
export const MEDIA_TICKET_TTL_MS = 5 * MINUTO;

// ─── Voz e câmera (§17, §27.1) ──────────────────────────────────────────────────────────
//
// **Não há teto de ocupação aqui, e a ausência é decisão (emenda de 2026-08-26, §90.)**
// `MAX_VOICE_PARTICIPANTS` (24), `MAX_CAMERAS` (6) e `SHARE_MAX_VIEWERS` (8) eram números
// de política, nunca invariantes: nada no `fold` dependia deles, o log não os carregava e
// quem os aplicava era o host, na sessão efêmera. O custo real é de máquina — a malha de
// voz é O(N) de conexão por participante e a estrela de tela é limitada pelo upload de
// quem apresenta —, e um número fixo no protocolo não mede máquina nenhuma.
//
// O que substitui não é outro número: é a degradação de §17.5, que já existe e é medida.
// O teto por canal de voz, escolhido por quem administra a comunidade, é o caminho aberto
// em `backlog.md` (B38) — configuração, não constante.

// ─── Enums numerados que viajam em material assinado ────────────────────────────────────

/**
 * §6.6 (fecha `HOLE-09`): `type` viaja como `u8` em `channel.create`, dentro de material
 * assinado — o número **é** contrato. `u8` fora de `{0,1}` é `E_VALIDATION.type`.
 */
export const CHANNEL_TYPE = { text: 0, voice: 1 } as const;

export function isValidChannelType(t: number): boolean {
  return t === CHANNEL_TYPE.text || t === CHANNEL_TYPE.voice;
}

/**
 * §6.6 (emenda de 2026-08-28): modo de fala do canal, viaja como `u8` opcional em
 * `channel.create`/`channel.update`, dentro de material assinado — o número é contrato.
 * Fora de `{0,1,2}` é `E_VALIDATION.speechMode` (R-29). `queue` é o modo de karaokê: a
 * fila de turnos é efêmera (§16.4) e só este modo gateia a transmissão por turno.
 */
export const SPEECH_MODE = { free: 0, queue: 1, admins: 2 } as const;

export function isSpeechMode(n: number): boolean {
  return n === SPEECH_MODE.free || n === SPEECH_MODE.queue || n === SPEECH_MODE.admins;
}

/**
 * §8.6 (R-29): faixa de `queueTurnSeconds`. O default de §6.6 (300) **não** é gravado no
 * log quando o campo vem ausente — quem lê aplica o default; gravar o default faria um
 * `channel.update` de outro campo reescrever um valor que ninguém escolheu.
 */
export const QUEUE_TURN_MIN_SECONDS = 30;
export const QUEUE_TURN_MAX_SECONDS = 3600;

/**
 * §8.6 (emenda de 2026-12-01, B38): faixa de `Channel.maxParticipants`. O teto é o de
 * **representação** — o campo viaja como `u16` —, não uma recomendação de capacidade: a da
 * malha de voz continua `BENCHMARK REQUIRED` (§17.6), e quem escolhe o número é quem
 * administra. `0` não é limite: no `channel.update` ele REMOVE o limite (§6.6).
 */
export const CHANNEL_MAX_PARTICIPANTS_MIN = 1;
export const CHANNEL_MAX_PARTICIPANTS_MAX = 65_535;

/**
 * §6.4.2 (fecha `HOLE-10`): `RoleColor` é `0..6`; `avatarColor`/`iconColor` são `0..7`,
 * porque `accent` (7) é a cor do próprio app e não é atribuível a cargo.
 *
 * Fora da faixa é `REJECTED`, **nunca clampado**: clampar faria duas réplicas com paletas de
 * tamanhos diferentes convergirem para cores diferentes a partir do mesmo log.
 */
export const ROLE_COLOR_MAX = 6;
export const AVATAR_COLOR_MAX = 7;

export function isRoleColor(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= ROLE_COLOR_MAX;
}

export function isAvatarColor(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= AVATAR_COLOR_MAX;
}

/**
 * §6.4.2 (emenda de 2026-12-08) — a cor livre: `0x00RRGGBB` num `u32`, campo de **extensão**
 * (§7.2 regra 1) de `identity.update` (`avatarRgb`) e `role.create`/`role.update`
 * (`colorRgb`). Ela nunca substitui o `u8` curado, que continua obrigatório ao lado dela e é o
 * que um binário anterior desenha.
 *
 * Fora da faixa o campo é **ignorado**, não recusado: §7.2 regra 1(c) proíbe o `fold` de
 * recusar por campo de extensão, porque o binário anterior aplicaria o mesmo registro.
 */
export const COLOR_RGB_MAX = 0xff_ff_ff;

export function isColorRgb(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= COLOR_RGB_MAX;
}

/**
 * §6.4.2/§8.6 (emenda de 2026-12-08) — a foto de perfil viaja **dentro** do `identity.update`
 * (`avatarImage`, extensão), e por isso tem teto de protocolo: 16 KiB, metade de
 * `MAX_ENVELOPE_BYTES`. Formato fechado: WebP. Vazio remove a foto. A imagem da comunidade
 * (`community.update.iconImage`, emenda de 2026-12-24) tem o mesmo teto e o mesmo formato.
 */
export const AVATAR_IMAGE_MAX_BYTES = 16_384;

/** `RIFF····WEBP` — o cabeçalho de contêiner de todo WebP. */
export function isAvatarImage(b: Uint8Array): boolean {
  return (
    b.length >= 12 &&
    b.length <= AVATAR_IMAGE_MAX_BYTES &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  );
}

// ─── Gênese (R-27) ──────────────────────────────────────────────────────────────────────

/** R-27: os registros de `seq` 0 a 5 formam a gênese. */
export const GENESIS_LENGTH = 6;
export const GENESIS_LAST_SEQ = GENESIS_LENGTH - 1;

// ─── Limites de campo (§8.6, tabela única e autoritativa) ───────────────────────────────

/**
 * §8.6. `cp` conta **code points** (escalares Unicode), `bytes` conta UTF-8. Grafema não
 * aparece em lugar nenhum: ele depende da tabela do ICU do runtime, que tem versão e pode
 * ser tailorizada por locale — contar grafema faria a interpretação do log ser função do
 * ambiente e violaria §1.5. Era a única brecha estrutural conhecida contra "mesma função em
 * todo nó" (`RISCO-01` de G1), e foi fechada trocando a unidade, não pinando ICU.
 */
export const LIMIT = {
  displayName: { minCp: 2, maxCp: 32 },
  communityName: { minCp: 2, maxCp: 40 },
  communityDescription: { minCp: 0, maxCp: 120 },
  communityIconEmoji: { minCp: 1, maxCp: 8, maxBytes: 32 },
  categoryName: { minCp: 1, maxCp: 32 },
  channelName: { minCp: 1, maxCp: 32 },
  channelTopic: { minCp: 0, maxCp: 120 },
  roleName: { minCp: 1, maxCp: 32 },
  nickname: { minCp: 1, maxCp: 32 },
  messageContent: { minCp: 1, maxCp: 4000, maxBytes: 16384 },
  reactionEmoji: { minCp: 1, maxCp: 8, maxBytes: 32 },
  moderationReason: { minCp: 0, maxCp: 200 },
  inviteLabel: { minCp: 0, maxCp: 40 },
  attachmentName: { minBytes: 1, maxBytes: 255 },
} as const;

/** §8.6 — `Invite.expiresAt` ∈ `[hostTs+60s, hostTs+365d]`; `maxUses` ∈ `[1, 10000]`. */
export const INVITE_EXPIRY_MIN_MS = 60 * SEGUNDO;
export const INVITE_EXPIRY_MAX_MS = 365 * DIA;
export const INVITE_MAX_USES_MIN = 1;
export const INVITE_MAX_USES_MAX = 10_000;

/** §8.6 — `Timeout.until` ∈ `[hostTs+60s, hostTs+30d]`. */
export const TIMEOUT_MIN_MS = 60 * SEGUNDO;
export const TIMEOUT_MAX_MS = 30 * DIA;
