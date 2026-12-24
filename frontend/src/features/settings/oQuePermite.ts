import type { Permission } from "../../domain/types";

/** O efeito de cada permissão (§9.1 de `backend-v2.md`), para quem vai marcá-la num cargo. */
export const O_QUE_PERMITE: Record<Permission, string> = {
  manage_community: "Mudar o nome, o ícone e a descrição, e revogar qualquer convite.",
  manage_channels: "Criar, editar, mover e excluir canais e categorias.",
  // U-07 — texto obrigatório.
  view_audit_log:
    "Esta permissão controla quem vê o log nesta interface. Como cada membro guarda uma cópia da comunidade, ela não é um segredo técnico.",
  send_messages: "Escrever nos canais de texto e abrir threads.",
  attach_files: "Enviar imagens e outros arquivos nas mensagens.",
  add_reactions: "Reagir às mensagens com emoji.",
  mention_everyone: "Avisar todo mundo de uma vez.",
  pin_messages: "Fixar e desafixar mensagens nos canais.",
  manage_messages: "Apagar mensagens de outras pessoas.",
  voice_speak: "Entrar nos canais de voz e falar neles.",
  voice_mute_others: "Silenciar outras pessoas e cuidar da fila de fala nas chamadas.",
  voice_share_screen: "Mostrar a tela e tocar o som do computador (Modo Música) nas chamadas.",
  create_invite: "Criar convites e revogar os próprios.",
  kick_members: "Tirar alguém da comunidade. A pessoa pode voltar com outro convite.",
  ban_members: "Tirar alguém e impedir que volte com a mesma identidade. Também revoga banimentos.",
  timeout_members: "Impedir alguém de escrever e de falar por um tempo.",
  manage_roles: "Criar, editar e excluir cargos abaixo do seu, e dar ou tirar esses cargos das pessoas.",
};
