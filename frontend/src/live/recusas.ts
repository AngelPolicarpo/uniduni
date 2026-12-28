import { escritaSuspensa, type EscritaSuspensa } from "../domain/escrita";
import type { Community } from "../domain/types";

/**
 * Recusa nomeada → frase em português (§20.1: "o texto em português é do renderer").
 *
 * As escritas de estrutura, cargo e comunidade são **confirma-depois-desenha** (A25, U-02): o
 * núcleo confere a regra e grava antes de responder, e quando ele recusa a tela mostra o motivo
 * em vez de desfazer um otimismo que nunca existiu. Os códigos abaixo são os declarados em §15.4
 * para esses comandos — nada é inventado aqui. O que está fora da lista (o núcleo repassa também
 * o código do sistema, como `EACCES`) ganha a frase de `E_INTERNAL`, que diz o que fazer.
 */
const FRASES: Record<string, string> = {
  // Estrutura (§15.4, channel.* / category.*)
  E_CHANNEL_NAME_TAKEN: "Já existe um canal com esse nome.",
  E_CHANNEL_NAME_EMPTY: "O canal precisa de um nome.",
  E_CHANNEL_NOT_FOUND: "Esse canal não existe mais.",
  E_CATEGORY_NOT_FOUND: "Essa categoria não existe mais.",
  E_LAST_CHANNEL: "A comunidade precisa de pelo menos um canal de texto.",
  E_LIMIT_EXCEEDED: "A comunidade já chegou ao máximo permitido. Para criar mais, exclua o que não usa.",

  // Cargos (§15.4, role.* / member.set*)
  E_PERMISSION_ESCALATION: "Você não pode dar a um cargo uma permissão que não tem.",
  E_HIERARCHY: "Esse cargo está no seu nível ou acima dele.",
  E_FOUNDER_IMMUTABLE: "O cargo de Fundador não pode ser alterado.",
  E_FOUNDER_TOP: "O Fundador fica sempre no topo.",
  E_BASE_ROLE_RESTRICTED: "O cargo base aceita só parte das alterações.",
  E_BASE_ROLE_REQUIRED: "O cargo base não pode ser removido.",

  // Moderação (§15.4 mod.*, §9.3)
  E_FOUNDER_IMMUNE: "O Fundador não pode ser moderado.",
  E_SELF_TARGET: "Você não pode moderar a si mesmo.",
  E_NOT_BANNED: "Esta pessoa já não está banida.",

  // Comunidade e convites (§15.4, community.* / invite.*)
  E_NOT_FOUNDER: "Só quem criou a comunidade pode fazer isso.",
  E_COMMUNITY_ENDED: "Esta comunidade foi encerrada.",
  E_INVITE_INVALID: "Este convite não vale mais.",
  E_INVITE_EXHAUSTED: "Este convite já foi usado o número máximo de vezes.",

  // Transversais (§20.2)
  E_PERMISSION_DENIED: "Seu cargo não tem permissão para esta ação.",
  // A comunidade ainda abre, ou esta conta está em uso em outro computador.
  E_NOT_READY: "Esta comunidade ainda não está pronta neste computador. Tente de novo em instantes.",
  E_PEER_UNREACHABLE: "Não foi possível falar com a outra pessoa agora. Tente de novo em instantes.",
  E_RATE_LIMITED: "Ações demais em pouco tempo. Espere um instante.",
  E_VALIDATION: "Algum campo não foi aceito. Confira o que você preencheu e tente de novo.",
  E_NOT_FOUND: "Isso não existe mais. Alguém pode ter excluído agora há pouco.",
  E_INTERNAL: "Algo deu errado. Tente de novo. Se continuar, feche e abra o Uniduni.",
  E_BUSY: "O Uniduni ainda está ocupado com outra coisa. Tente de novo em instantes.",
  // A porta com o processo que guarda os dados caiu e ainda não voltou (§15.2 passo 2).
  E_NO_PORT: "O Uniduni ainda está se reconectando. Tente de novo em instantes.",
  E_UNKNOWN_COMMAND: "Parte do Uniduni ainda está na versão anterior. Feche-o e abra de novo.",
  // §15.2 passo 5 / §15.1 r. 6 — a resposta se perdeu, não a ação: ela pode ter acontecido, e
  // "tente de novo" convidaria a repetir o que talvez já esteja feito. Quem diz é a tela relida.
  E_CORE_RESTARTED: "O Uniduni reiniciou antes de responder. Confira se a mudança aconteceu antes de tentar de novo.",
  E_TIMEOUT: "A resposta demorou demais. Confira se a mudança aconteceu antes de tentar de novo.",
  // §11.4 passo 5 (emenda de 2026-12-01, B65) — a escrita não foi gravada porque faltou espaço
  // neste computador; a faixa do shell diz o resto.
  E_STORAGE_FULL: "Faltou espaço em disco e a mudança não foi gravada.",
  E_VERSION_UNSUPPORTED:
    "Vocês usam versões diferentes do Uniduni. Quem estiver com a mais antiga precisa atualizar.",

  // Mensagens e anexos (§15.4 message.* e blob.*; o catálogo de §20.2)
  E_MESSAGE_DELETED: "A mensagem foi apagada.",
  E_CANNOT_EDIT_OTHERS: "Só quem escreveu pode editar a mensagem.",
  E_PAYLOAD_TOO_LARGE: "A mensagem é grande demais para enviar.",
  E_CHANNEL_READ_ONLY: "Este canal é somente leitura para o seu cargo.",
  E_TIMED_OUT: "Você está em timeout nesta comunidade.",
  E_BANNED: "Seu acesso a esta comunidade foi encerrado por banimento.",
  E_NOT_MEMBER: "Você não é mais membro desta comunidade.",
  E_REACTION_LIMIT: "Esta mensagem já tem 20 emojis diferentes.",
  E_THREAD_EXISTS: "Esta mensagem já tem uma thread.",
  E_OUTBOX_FULL: "Há mensagens demais esperando para sair desta comunidade. Espere elas andarem.",
  // §13.8 — não há teto de tamanho: o que chega aqui com este código é o arquivo de 0 byte.
  E_ATTACHMENT_TOO_LARGE: "O arquivo está vazio.",
  E_FILE_UNREADABLE: "Não foi possível ler o arquivo.",
  E_BLOB_NOT_STAGED: "O anexo ainda não terminou de ser preparado.",
  E_TICKET_INVALID: "A escolha do arquivo venceu. Escolha-o de novo.",
  E_NO_PEERS: "Ninguém com este arquivo está online agora.",
  E_NOT_DOWNLOADED: "Baixe o arquivo antes de abri-lo.",
  E_TYPE_NOT_OPENABLE: "Este tipo de arquivo não abre pelo Uniduni. Use Mostrar na pasta.",

  // Voz e tela (§15.4 "Mídia")
  E_CHANNEL_NOT_VOICE: "Este canal não é uma sala de voz.",
  E_CHANNEL_FULL: "Esta sala está cheia.",
  E_SESSION_GONE: "Esta chamada já terminou.",
  E_ALREADY_SHARING: "Você já está compartilhando a tela.",
  E_QUEUE_CLOSED: "A fila está fechada.",

  // Identidade e backup (§15.4 "Identidade e app", §5.5; U-01 e U-35, emenda de 2026-12-08)
  E_NO_IDENTITY: "Este computador ainda não tem uma conta. Crie uma, ou restaure o seu backup.",
  E_BAD_PASSPHRASE: "A frase secreta não abre este backup. Confira a frase, ou se o arquivo é o certo.",
  E_MALFORMED: "Este arquivo não é um backup de identidade do Uniduni, ou está corrompido.",
  E_IDENTITY_EXISTS: "Esta conta já tem uma identidade.",
  E_IDENTITY_IN_OTHER_ACCOUNT: "Esta identidade já está neste computador, em outra conta. Use Trocar de conta.",
  E_KEYSTORE_UNAVAILABLE: "O cofre de chaves do sistema não respondeu. Tente de novo em instantes.",
  E_WIPE_INCOMPLETE: "Nem tudo foi apagado. Tente de novo. O que já saiu não volta.",
};

/** §13.2 — a única `E_VALIDATION` de quem anexa: longo demais, ou um nome que o Windows não aceita. */
export const NOME_DE_ARQUIVO_RECUSADO =
  "O nome deste arquivo é longo demais ou não funciona em todos os computadores. Renomeie e tente de novo.";

/** O `E_NOT_FOUND` de quem mexe num cargo: outra pessoa o excluiu enquanto ele estava aberto aqui. */
export const CARGO_SUMIU = "Esse cargo não existe mais.";

export function motivoDaRecusa(code: string): string {
  const frase = FRASES[code];
  if (frase !== undefined) return frase;
  // O código não serve a quem lê a tela, mas serve a quem investiga.
  console.warn("[recusas] código sem frase:", code);
  return FRASES.E_INTERNAL;
}

/**
 * O motivo guardado de uma escrita que falhou, no formato que §9 2.1 fixa para a linha e o
 * aviso — "Não foi possível enviar (motivo)" (emendas B18 e B65): minúsculo, sem ponto final.
 * A store guarda o que o fio disse — um código (`E_…`, ou do sistema, como `EACCES`) ou uma
 * frase já pronta — e a tela traduz aqui. Entre parênteses cabe só a primeira frase da recusa:
 * o que fazer está nos botões ao lado.
 */
export function explicarFalha(motivo: string): string {
  if (!/^[A-Z][A-Z0-9_]+$/.test(motivo)) return motivo.trim();
  const [frase] = motivoDaRecusa(motivo).split(/\.(?: |$)/);
  return frase.charAt(0).toLowerCase() + frase.slice(1);
}

const PARADA: Record<EscritaSuspensa, string> = {
  historico: "Não dá mais para mudar nada nesta comunidade",
  entrando: "Você ainda está entrando nesta comunidade",
  "noutro-computador": "Você está usando esta conta em outro computador",
  "nao-abriu": "Esta comunidade não abriu neste computador",
};

/**
 * Por que o gatilho de uma ação está desligado agora (U-02: a ação é sua, o momento é que não é);
 * `null` quando dá para agir. Não ter ninguém ligado não é motivo: o que se muda vale aqui na hora
 * e chega aos outros quando alguém aparecer.
 */
export function motivoParada(community: Community | undefined): string | null {
  const suspensa = escritaSuspensa(community);
  return suspensa === null ? null : PARADA[suspensa];
}
