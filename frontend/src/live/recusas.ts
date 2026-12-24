import type { HostStatus } from "../domain/types";

/**
 * Recusa nomeada → frase em português (§20.1: "o texto em português é do renderer").
 *
 * As escritas de estrutura, cargo e comunidade são **confirma-depois-desenha** (A25, U-02):
 * exigem host online, não enfileiram, e quando o núcleo recusa a tela mostra o motivo em vez
 * de desfazer um otimismo que nunca existiu. Os códigos abaixo são os declarados em §15.4
 * para esses comandos — nada é inventado aqui. O que está fora da lista (o núcleo repassa
 * também o código do sistema, como `EACCES`) ganha a frase de `E_INTERNAL`, que diz o que fazer.
 */
const FRASES: Record<string, string> = {
  // Estrutura (§15.4, channel.* / category.*)
  E_CHANNEL_NAME_TAKEN: "Já existe um canal com esse nome.",
  E_CHANNEL_NAME_EMPTY: "O canal precisa de um nome.",
  E_CHANNEL_NOT_FOUND: "Esse canal não existe mais.",
  E_CATEGORY_NOT_FOUND: "Essa categoria não existe mais.",
  E_LAST_CHANNEL: "A comunidade precisa de pelo menos um canal de texto.",
  E_LIMIT_EXCEEDED: "A comunidade já chegou ao máximo permitido. Para criar mais, exclua o que não usa.",
  // §7.4 (emenda de 2026-12-11) — uma op nova dentro do `v = 3` (`category.move`) chega a um
  // host num binário anterior, que não a conhece e a recusa. Do lado de cá nada está errado.
  E_UNKNOWN_KIND: "O host desta comunidade ainda usa uma versão anterior do Uniduni, que não aceita esta mudança.",

  // Cargos (§15.4, role.* / member.set*)
  E_PERMISSION_ESCALATION: "Você não pode dar a um cargo permissão que você mesmo não tem.",
  E_HIERARCHY: "Esse cargo está no seu nível ou acima dele.",
  E_FOUNDER_IMMUTABLE: "O cargo de Fundador não pode ser alterado.",
  E_FOUNDER_TOP: "O Fundador fica sempre no topo.",
  E_BASE_ROLE_RESTRICTED: "O cargo base aceita só parte das alterações.",
  E_BASE_ROLE_REQUIRED: "O cargo base não pode ser removido.",
  E_NICKNAME_SELF_ONLY: "Só dá para mudar o próprio apelido.",

  // Moderação (§15.4 mod.*, §9.3)
  E_FOUNDER_IMMUNE: "O Fundador não pode ser moderado.",
  E_HOST_IMMUNE: "Quem hospeda a comunidade não pode ser moderado.",
  E_SELF_TARGET: "Você não pode moderar a si mesmo.",
  E_NOT_BANNED: "Esta pessoa já não está banida.",

  // Comunidade (§15.4, community.*)
  E_NOT_HOST: "Só quem hospeda a comunidade pode fazer isso.",
  E_HOST_CANNOT_LEAVE: "Quem hospeda não pode sair da própria comunidade.",
  E_COMMUNITY_ENDED: "Esta comunidade foi encerrada.",
  E_SUCCESSION_DENIED: "A sucessão foi recusada.",

  // Transversais (§20.2)
  E_PERMISSION_DENIED: "Seu cargo não tem permissão para esta ação.",
  E_HOST_UNAVAILABLE: "Sem conexão com quem hospeda agora.",
  E_RATE_LIMITED: "Ações demais em pouco tempo. Espere um instante.",
  E_VALIDATION: "Algum campo não foi aceito. Confira o que você preencheu e tente de novo.",
  E_NOT_FOUND: "Isso não existe mais. Alguém pode ter excluído agora há pouco.",
  E_INTERNAL: "Algo deu errado no Uniduni. Tente de novo; se continuar, feche e abra o aplicativo.",
  E_BUSY: "Quem hospeda está com muita coisa para processar. Tente de novo em instantes.",
  E_SWARM_DEGRADED: "Sem conexão com a rede agora.",
  E_PEER_UNREACHABLE: "Não foi possível alcançar a outra pessoa agora.",
  E_CLOCK_UNREASONABLE: "A data ou a hora deste computador está errada. Acerte o relógio e tente de novo.",
  // A porta com o processo que guarda os dados caiu e ainda não voltou (§15.2 passo 2).
  E_NO_PORT: "O Uniduni ainda está se reconectando. Tente de novo em instantes.",
  E_UNKNOWN_COMMAND: "Parte do Uniduni ainda está na versão anterior. Feche e abra o aplicativo.",
  // §15.2 passo 5 / §15.1 r. 6 (emenda de 2026-12-01, B18) — a resposta se perdeu, não a
  // ação: ela pode ter acontecido. "Tente de novo" convidava a repetir o que talvez já
  // estivesse feito; a tela relida (o reinício relê sozinho, o evento relê no prazo
  // estourado) é quem diz.
  E_CORE_RESTARTED: "O Uniduni reiniciou antes de responder. Confira se a mudança aconteceu antes de tentar de novo.",
  E_TIMEOUT: "A resposta demorou demais. Confira se a mudança aconteceu antes de tentar de novo.",
  // §11.4 passo 5 (emenda de 2026-12-01, B65) — a escrita não foi gravada porque faltou
  // espaço: no host, quando a mudança vai até ele; aqui, quando é o disco desta máquina (e aí
  // a faixa do shell diz o resto).
  E_STORAGE_FULL: "Faltou espaço em disco e a mudança não foi gravada.",
  // §7.2 regra 5 e §16.3 — a recusa vem nos dois casos: a réplica viu registro de versão mais
  // nova, ou o host fala outra versão (emenda de 2026-12-02, B15). No segundo, o núcleo não
  // sabe qual lado está atrás, e "atualize" seria falso quando é o host. A faixa do canal diz o
  // que fazer em cada caso.
  E_VERSION_UNSUPPORTED:
    "Este aplicativo e esta comunidade estão em versões diferentes do Uniduni. Escrever aqui fica suspenso até elas ficarem iguais.",
  // §18.9 (emenda de 2026-12-02, B70) — retentável: na fila, a mensagem espera a escolha.
  E_COMMUNITY_FORKED:
    "As cópias desta comunidade divergiram. Escrever fica suspenso até quem hospeda escolher a cópia que fica.",

  // Mensagens (§15.4 message.*, §11.4; o catálogo de §20.2 em core/src/l1/errors/codes.ts)
  E_MESSAGE_DELETED: "A mensagem foi apagada.",
  E_CANNOT_EDIT_OTHERS: "Só quem escreveu pode editar a mensagem.",
  E_ALREADY_SENT: "A mensagem já foi enviada.",
  E_PAYLOAD_TOO_LARGE: "A mensagem é grande demais para enviar.",
  E_CHANNEL_READ_ONLY: "Este canal é somente leitura para o seu cargo.",
  E_TIMED_OUT: "Você está em timeout nesta comunidade.",
  E_BANNED: "Seu acesso a esta comunidade foi encerrado por banimento.",
  E_NOT_MEMBER: "Você não é mais membro desta comunidade.",
  E_REACTION_LIMIT: "Esta mensagem já tem 20 emojis diferentes.",
  E_THREAD_EXISTS: "Esta mensagem já tem uma thread.",
  // R-15 — a janela conta registros da comunidade, e não tempo: esperar parado não a abre.
  E_QUOTA_EXCEEDED:
    "Você chegou ao limite de mensagens e mudanças nesta comunidade. Ele abre de novo conforme as outras pessoas escrevem.",
  E_OUTBOX_FULL: "A fila de envio desta comunidade está cheia. Espere ela andar.",
  // §13.8 — não há teto de tamanho: o que chega aqui com este código é o arquivo de 0 byte.
  E_ATTACHMENT_TOO_LARGE: "O arquivo está vazio.",
  E_FILE_UNREADABLE: "Não foi possível ler o arquivo.",
  E_BLOB_NOT_STAGED: "O anexo ainda não terminou de ser preparado.",
  E_NO_PEERS: "Ninguém com este arquivo está online agora.",

  // Identidade e backup (§15.4 "Identidade e app", §5.5; U-01 e U-35, emenda de 2026-12-08)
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

/** §11.7 — os motivos nomeados de `message.dropped`, ditos a quem escreveu. */
const DESCARTES: Record<string, string> = {
  "channel-deleted": "o canal foi excluído",
  "community-ended": "a comunidade foi encerrada",
  "left-community": "você saiu da comunidade",
  banned: "seu acesso a esta comunidade foi encerrado por banimento",
  kicked: "seu acesso a esta comunidade foi encerrado por expulsão",
  "permission-lost": "seu cargo perdeu a permissão para isso",
  expired: "esperou tempo demais para chegar a quem hospeda",
  "client-outdated": "este aplicativo e esta comunidade estão em versões diferentes do Uniduni",
  cancelled: "o envio foi descartado",
};

/**
 * O motivo guardado de uma escrita que falhou, no formato que §9 2.1 fixa para a linha e o
 * aviso — "Não foi possível enviar (motivo)" (emendas B18 e B65): minúsculo, sem ponto final.
 * A store guarda o que o fio disse — um código (`E_…`, ou do sistema, como `EACCES`), um
 * descarte (`descartada (motivo)`) ou uma frase já pronta — e a tela traduz aqui. Entre
 * parênteses cabe só a primeira frase da recusa: o que fazer está nos botões ao lado.
 */
export function explicarFalha(motivo: string): string {
  const descarte = /^descartada \((.+)\)$/.exec(motivo)?.[1];
  if (descarte !== undefined) {
    const frase = DESCARTES[descarte];
    if (frase === undefined) console.warn("[recusas] descarte sem frase:", descarte);
    return frase ?? DESCARTES.cancelled;
  }
  if (!/^[A-Z][A-Z0-9_]+$/.test(motivo)) return motivo.trim();
  const [frase] = motivoDaRecusa(motivo).split(/\.(?: |$)/);
  return frase.charAt(0).toLowerCase() + frase.slice(1);
}

/**
 * U-02/U-23: com o host fora do ar o gatilho de estrutura fica **visível e desabilitado**,
 * com tooltip — a ação é sua, o momento é que não é. `reconnecting` conta como fora: a op é
 * síncrona e não enfileira, então oferecer o botão seria prometer o que não se cumpre.
 */
export const OFFLINE_HINT = "só muda com o host conectado";

/**
 * §16.3 (emenda de 2026-12-02, B15) — com o host em outra versão o gatilho fica desligado pela
 * mesma razão (a escrita não sai daqui), mas o host está conectado, e "só muda com o host
 * conectado" seria falso.
 */
export const VERSION_HINT = "só muda quando este aplicativo e o de quem hospeda estiverem na mesma versão";

/**
 * §18.9 (emenda de 2026-12-02, B70) — com o log bifurcado nada se escreve, e o host pode estar
 * de pé: a dica diz do que depende.
 */
export const FORK_HINT = "só muda depois da escolha da cópia que fica";

/**
 * §11, B4 (exceções) — voz precisa do host de pé. O canal de voz fica visível e desligado com
 * este motivo (emenda de 2026-12-11 a §8 1.1); antes o clique virava um toast de erro.
 */
export function motivoSemVoz(hostStatus: HostStatus): string {
  if (hostStatus === "incompatible")
    return "Voz indisponível: este aplicativo e o de quem hospeda usam versões diferentes";
  if (hostStatus === "forked") return "Voz indisponível até a escolha da cópia que fica";
  return "Voz precisa do host conectado";
}

/** O porquê do gatilho desligado, dito pelo estado do host que o desligou. */
export function dicaSemHost(hostStatus: HostStatus): string {
  if (hostStatus === "forked") return FORK_HINT;
  return hostStatus === "incompatible" ? VERSION_HINT : OFFLINE_HINT;
}
