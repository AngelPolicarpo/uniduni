import type { Permission } from "../../domain/types";

/**
 * O que o nome da permissão não diz (§9.1 de `backend-v2.md`): o que mais vem junto, até onde
 * vai, o que não impede. A que se explica pelo nome fica sem descrição.
 */
export const O_QUE_PERMITE: Partial<Record<Permission, string>> = {
  manage_community: "Mudar nome, ícone e descrição, e revogar qualquer convite.",
  manage_channels: "Inclui as categorias.",
  // U-07 — texto obrigatório.
  view_audit_log:
    "Controla quem vê o log nesta interface. Não é um segredo técnico: cada membro guarda uma cópia da comunidade.",
  send_messages: "Inclui abrir threads.",
  mention_everyone: "Notifica todos os membros do canal.",
  manage_messages: "Apagar mensagens de outras pessoas.",
  voice_speak: "Inclui entrar nos canais de voz.",
  voice_mute_others: "Permite conduzir a fila, silenciar, mover entre canais autorizados e desconectar da voz quem tem cargo inferior.",
  voice_share_screen: "Inclui o Modo Música.",
  create_invite: "Criar convites e revogar os próprios.",
  kick_members: "A pessoa pode voltar com outro convite.",
  ban_members: "Impede que a pessoa volte com a mesma identidade. Inclui revogar banimentos.",
  timeout_members: "Impede a pessoa de escrever e de falar por um tempo.",
  manage_roles: "Só os cargos abaixo do seu. Inclui dar e tirar esses cargos das pessoas.",
};
