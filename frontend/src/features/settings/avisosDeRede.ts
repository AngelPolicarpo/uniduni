import type { ConfigInvalida, StunDeTerceiro } from "../../store/settingsStore";

// Os textos da aba Rede (§10, 3.1) e do seletor de presença que falam de rede. Puros, para
// que o teste prove o que a tela diz sem montar a tela.

/**
 * U-21 (`deltas-ux-v2.md`; `backend-v2.md` §25.5) — como cada chave de rede sensível
 * aparece no indicador. O nome técnico vai junto porque é por ele que se desfaz: a
 * variável de ambiente ou a flag com que o app foi aberto.
 */
export const ROTULO_DA_CHAVE_DE_REDE: Record<string, string> = {
  P2P_BOOTSTRAP: "Servidores de entrada da rede P2P (P2P_BOOTSTRAP)",
  P2P_STUN_SERVERS: "Servidor público de descoberta de endereço (P2P_STUN_SERVERS)",
  P2P_DATA_DIR: "Pasta de dados do app (--user-data-dir)",
};

/** `stun:host:porta` → `host:porta`: o prefixo não diz nada a quem lê. */
export function nomesDosServidores(servers: readonly string[]): string {
  return servers.map((s) => s.replace(/^stuns?:(\/\/)?/i, "")).join(", ");
}

/**
 * O aviso de §17.2 ("configurável, com aviso"), ao lado da chave que ele explica. Diz o
 * que a chave faz e o que ela NÃO faz: desligar não esconde o IP de todo mundo — o
 * endereço continua anunciado na DHT (`backend-v2.md` §25.8, L-20) —, só deixa de
 * contatar ESTE servidor.
 */
export function avisoDoStunDeTerceiro(stun: StunDeTerceiro): string {
  if (stun.source === "env" && stun.servers.length === 0) {
    return "Desligado pelo ambiente (P2P_STUN_SERVERS vazio) com que o app foi aberto. Nenhum servidor público é consultado, e chamadas entre redes diferentes podem não conectar.";
  }
  const servidor = nomesDosServidores(stun.servers);
  const base =
    `Numa chamada, o app primeiro pergunta seu endereço público a quem hospeda a comunidade — ou, numa conversa direta, à outra pessoa. ` +
    `Se não houver resposta em alguns segundos, pergunta a ${servidor}, e esse servidor vê o seu IP. ` +
    `Desligado, o app não contata ${servidor} (nem no diagnóstico abaixo), mas chamadas entre redes diferentes podem não conectar. ` +
    `A mudança vale a partir da próxima chamada.`;
  return stun.source === "env"
    ? `${base} Agora a escolha é do ambiente (P2P_STUN_SERVERS) com que o app foi aberto, e a chave fica travada enquanto ele estiver definido.`
    : base;
}

/**
 * U-27 (`deltas-ux-v2.md`, texto obrigatório; `backend-v2.md` §25.8 L-20) — "Invisível" é
 * invisibilidade na interface, não anonimato de rede. Vai no seletor de presença (3.1 e o
 * popover de 1.4) e na aba Rede, que são as duas superfícies que L-20 nomeia.
 */
export const AVISO_INVISIVEL_NA_REDE =
  "Invisível esconde você da lista de membros. Ele não esconde que este computador está conectado à comunidade — isso é visível para quem participa da mesma rede de distribuição.";

/**
 * U-26 (`deltas-ux-v2.md`) — não há descoberta em rede local: o produto depende da DHT, e a
 * aba Rede é onde isso fica declarado.
 */
export const AVISO_SEM_DESCOBERTA_LOCAL =
  "Este app encontra as outras pessoas pela internet, por uma rede de distribuição (DHT). Dois computadores na mesma rede local, sem acesso à internet, não se encontram.";

/** O texto do seletor quando "Invisível" está escolhido: o que continua (§8 1.4) e o que não esconde (U-27). */
export const TEXTO_PRESENCA_INVISIVEL = `Você aparece como offline, mas continua recebendo tudo normalmente. ${AVISO_INVISIVEL_NA_REDE}`;

/**
 * U-22 (`deltas-ux-v2.md`, texto obrigatório; `backend-v2.md` §25.6) — o ACK que o histórico
 * desmente. A frase é a de U-22, com o número concordando; a segunda diz o que o app já fez
 * (§11.6 devolve cada uma à fila) e o que não pode fazer (L-1: detectável, não impedível).
 */
export function textoDesmentidos(n: number): string {
  const oQue =
    n === 1
      ? "Quem hospeda confirmou 1 operação sua que não aparece no histórico da comunidade."
      : `Quem hospeda confirmou ${n} operações suas que não aparecem no histórico da comunidade.`;
  const reenvio = n === 1 ? "O app volta a enviá-la." : "O app volta a enviá-las.";
  return `${oQue} ${reenvio} Confirmar sem registrar é como a omissão aparece: dá para perceber, não para impedir.`;
}

/**
 * §24.5 (L-18) — registros do log com assinatura que não fecha. "Alarme, não defesa": a tela
 * diz o que isso indica e que o app não desconecta por isso.
 */
export function textoAssinaturasInvalidas(n: number): string {
  const oQue =
    n === 1
      ? "O histórico desta comunidade tem 1 registro com assinatura inválida."
      : `O histórico desta comunidade tem ${n} registros com assinatura inválida.`;
  return `${oQue} É sinal de que quem hospeda adulterou o registro ou de que os dados se corromperam. O app continua conectado: isto é um alarme, não uma defesa.`;
}

/**
 * `backend-v2.md` §27.2 (emenda de 2026-12-01, B82) — uma linha de `config.invalid`: qual
 * chave, de onde veio, o que foi pedido e o que valeu. O nome técnico fica, porque é por ele
 * que se corrige; a origem diz ONDE corrigir.
 */
export function textoDaConfigInvalida(i: ConfigInvalida): string {
  if (i.key === "config.json") return `config.json: ${i.given}. O arquivo inteiro foi ignorado.`;
  const onde = i.source === "env" ? "variável de ambiente" : "config.json";
  if (i.given === "(omitido)") return `${i.key} (${onde}): ${i.used}.`;
  return `${i.key} (${onde}): pedido ${i.given}, usado ${i.used}.`;
}
