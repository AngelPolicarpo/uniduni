import type { HostStatus } from "../domain/types";

/**
 * Recusa nomeada → frase em português (§20.1: "o texto em português é do renderer").
 *
 * As escritas de estrutura, cargo e comunidade são **confirma-depois-desenha** (A25, U-02):
 * exigem host online, não enfileiram, e quando o núcleo recusa a tela mostra o motivo em vez
 * de desfazer um otimismo que nunca existiu. Os códigos abaixo são os declarados em §15.4
 * para esses comandos — nada é inventado aqui, e um código fora da lista aparece cru, que é
 * melhor do que uma frase genérica escondendo um caso não previsto.
 */
const FRASES: Record<string, string> = {
  // Estrutura (§15.4, channel.* / category.*)
  E_CHANNEL_NAME_TAKEN: "Já existe um canal com esse nome.",
  E_CHANNEL_NAME_EMPTY: "O canal precisa de um nome.",
  E_CHANNEL_NOT_FOUND: "Esse canal não existe mais.",
  E_CATEGORY_NOT_FOUND: "Essa categoria não existe mais.",
  E_LAST_CHANNEL: "A comunidade precisa de pelo menos um canal.",
  E_LIMIT_EXCEEDED: "Limite da comunidade atingido.",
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

  // Comunidade (§15.4, community.*)
  E_NOT_HOST: "Só quem hospeda a comunidade pode fazer isso.",
  E_HOST_CANNOT_LEAVE: "Quem hospeda não pode sair da própria comunidade.",
  E_COMMUNITY_ENDED: "Esta comunidade foi encerrada.",
  E_SUCCESSION_DENIED: "A sucessão foi recusada.",

  // Transversais (§20.2)
  E_PERMISSION_DENIED: "Seu cargo não tem permissão para esta ação.",
  E_HOST_UNAVAILABLE: "Sem conexão com quem hospeda agora.",
  E_RATE_LIMITED: "Ações demais em pouco tempo. Espere um instante.",
  E_VALIDATION: "Algum campo está fora do permitido.",
  E_NOT_FOUND: "Não encontrado.",
  // §15.2 passo 5 / §15.1 r. 6 (emenda de 2026-12-01, B18) — a resposta se perdeu, não a
  // ação: ela pode ter acontecido. "Tente de novo" convidava a repetir o que talvez já
  // estivesse feito; a tela relida (o reinício relê sozinho, o evento relê no prazo
  // estourado) é quem diz.
  E_CORE_RESTARTED: "O núcleo reiniciou antes de responder. Confira se a mudança aconteceu antes de tentar de novo.",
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
  E_CHANNEL_READ_ONLY: "Este canal é somente leitura para o seu cargo.",
  E_TIMED_OUT: "Você está em timeout nesta comunidade.",
  E_BANNED: "Você foi banido desta comunidade.",
  E_NOT_MEMBER: "Você não é mais membro desta comunidade.",
  E_REACTION_LIMIT: "Esta mensagem já tem 20 emojis diferentes.",
  E_THREAD_EXISTS: "Esta mensagem já tem uma thread.",
  E_QUOTA_EXCEEDED: "Mensagens demais em pouco tempo. Espere um instante.",
  E_OUTBOX_FULL: "A fila de envio desta comunidade está cheia. Espere ela andar.",
  E_ATTACHMENT_TOO_LARGE: "O arquivo passa do tamanho máximo de anexo.",
  E_FILE_UNREADABLE: "Não foi possível ler o arquivo.",
  E_BLOB_NOT_STAGED: "O anexo ainda não terminou de ser preparado.",

  // Identidade e backup (§15.4 "Identidade e app", §5.5; U-01 e U-35, emenda de 2026-12-08)
  E_BAD_PASSPHRASE: "A frase secreta não abre este backup. Confira a frase, ou se o arquivo é o certo.",
  E_MALFORMED: "Este arquivo não é um backup de identidade do Uniduni, ou está corrompido.",
  E_IDENTITY_EXISTS: "Esta conta já tem uma identidade.",
  E_IDENTITY_IN_OTHER_ACCOUNT: "Esta identidade já está neste computador, em outra conta. Use Trocar de conta.",
  E_KEYSTORE_UNAVAILABLE: "O cofre de chaves do sistema não respondeu. Tente de novo em instantes.",
  E_WIPE_INCOMPLETE: "Nem tudo foi apagado. Tente de novo — o que já saiu não volta.",
};

export function motivoDaRecusa(code: string): string {
  return FRASES[code] ?? `Não foi possível concluir (${code}).`;
}

/** §11.7 — os motivos nomeados de `message.dropped`, ditos a quem escreveu. */
const DESCARTES: Record<string, string> = {
  "channel-deleted": "o canal foi apagado",
  "community-ended": "a comunidade foi encerrada",
  "left-community": "você saiu da comunidade",
  banned: "você foi banido desta comunidade",
  kicked: "você foi expulso desta comunidade",
  "permission-lost": "seu cargo perdeu a permissão para isso",
  expired: "ficou tempo demais na fila sem chegar ao registro da comunidade",
  "client-outdated": "este aplicativo e esta comunidade estão em versões diferentes do Uniduni",
  cancelled: "o envio foi descartado",
};

/**
 * O motivo guardado de uma escrita que falhou, no formato que §9 2.1 fixa para a linha e o
 * aviso — "Não foi possível enviar (motivo)" (emendas B18 e B65): minúsculo, sem ponto final.
 * A store guarda o que o fio disse — um código (`E_…`), um descarte (`descartada (motivo)`)
 * ou uma frase já pronta — e a tela traduz aqui: antes o código ia cru para os parênteses.
 */
export function explicarFalha(motivo: string): string {
  if (/^E_[A-Z0-9_]+$/.test(motivo)) {
    const frase = FRASES[motivo];
    if (frase === undefined) return `código ${motivo}`;
    return (frase.charAt(0).toLowerCase() + frase.slice(1)).replace(/\.$/, "");
  }
  const descarte = /^descartada \((.+)\)$/.exec(motivo);
  if (descarte !== null) return DESCARTES[descarte[1]!] ?? `descartada: ${descarte[1]}`;
  return motivo.trim();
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
