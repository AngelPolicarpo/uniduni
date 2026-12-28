import type { AjudaNasChamadas } from "../../ipc/dto";
import type { ConfigInvalida, NatType, StunDeTerceiro } from "../../store/settingsStore";

// Os textos da aba Rede (§10, 3.1) e do seletor de presença que falam de rede. Puros, para
// que o teste prove o que a tela diz sem montar a tela.

/**
 * O que a medida de `diag.run` quer dizer para as chamadas de quem lê (§24.3), com o nome
 * técnico à parte. Nenhuma promete que a chamada fecha: a sonda mede o mapeamento do NAT, não
 * o filtro. Num caminho relayado, voz e câmera seguem; a tela é que exige conexão direta (§17.3).
 */
const LEITURA_DO_NAT: Record<NatType, { titulo: string; efeito: string; termo: string }> = {
  open: {
    titulo: "Conexão direta liberada",
    efeito: "As outras pessoas alcançam este computador sem intermediário.",
    termo: "sem NAT restritivo",
  },
  moderate: {
    titulo: "Conexão direta na maioria dos casos",
    efeito: "Voz, vídeo e tela costumam conectar sem dificuldade.",
    termo: "NAT moderado",
  },
  cgnat: {
    titulo: "Conexão direta difícil nesta rede",
    efeito:
      "Voz e câmera seguem por um caminho mais longo, e compartilhar a tela pode falhar. É comum em rede móvel e em alguns provedores.",
    termo: "CGNAT ou NAT simétrico",
  },
};

export function leituraDoDiagnostico(medida: {
  natType: NatType;
  connectedPeers: number;
  stunReachable: boolean | null;
}): { titulo: string; efeito: string; detalhe: string | null; bom: boolean } {
  // `cgnat` é também o pior caso que o núcleo assume quando nenhuma sonda volta (§15.4). Sem
  // ninguém conectado e sem servidor alcançado, culpar o provedor seria chute.
  if (medida.natType === "cgnat" && medida.connectedPeers === 0 && medida.stunReachable === false) {
    return {
      titulo: "Sem resposta da rede",
      efeito: "Confira se este computador está na internet e meça de novo.",
      detalhe: null,
      bom: false,
    };
  }
  const { titulo, efeito, termo } = LEITURA_DO_NAT[medida.natType];
  const n = medida.connectedPeers;
  const pessoas =
    n === 0 ? "Ninguém conectado agora" : n === 1 ? "1 pessoa conectada agora" : `${n} pessoas conectadas agora`;
  return { titulo, efeito, detalhe: `${pessoas} · ${termo}`, bom: medida.natType !== "cgnat" };
}

/**
 * U-21 (`deltas-ux-v2.md`; `backend-v2.md` §25.5) — como cada chave de rede sensível
 * aparece no indicador. O nome técnico vai junto porque é por ele que se desfaz: a
 * variável de ambiente ou a flag com que o app foi aberto.
 */
export const ROTULO_DA_CHAVE_DE_REDE: Record<string, string> = {
  P2P_BOOTSTRAP: "Servidores de entrada da rede P2P (P2P_BOOTSTRAP)",
  P2P_STUN_SERVERS: "Servidor público de descoberta de endereço (P2P_STUN_SERVERS)",
  P2P_DATA_DIR: "Pasta de dados (--user-data-dir)",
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
    return "Desligado pela variável P2P_STUN_SERVERS, que está vazia. Chamadas entre redes diferentes podem não conectar.";
  }
  const servidor = nomesDosServidores(stun.servers);
  const base =
    `Numa chamada, se nenhuma das pessoas conectadas puder dizer o endereço deste computador na internet, o Uniduni pergunta a ${servidor}, que vê o seu IP. ` +
    `Desligado, esse servidor nunca é consultado, e chamadas entre redes diferentes podem não conectar. ` +
    `A mudança vale a partir da próxima chamada.`;
  return stun.source === "env"
    ? `${base} Quem decide agora é a variável P2P_STUN_SERVERS: a chave fica travada enquanto ela existir.`
    : base;
}

/**
 * U-27 (`deltas-ux-v2.md`, texto obrigatório; `backend-v2.md` §25.8 L-20) — "Invisível" é
 * invisibilidade na interface, não anonimato de rede. Vai no seletor de presença (3.1 e o
 * popover de 1.4) e na aba Rede, que são as duas superfícies que L-20 nomeia.
 */
export const AVISO_INVISIVEL_NA_REDE =
  "Invisível esconde você da lista de membros, mas não esconde que este computador está conectado à comunidade: isso é visível para quem participa da mesma rede de distribuição.";

/**
 * §25.8 — não há servidor no meio: quem participa da mesma comunidade se liga direto. É também o
 * que a entrada numa comunidade avisa (§7 0.2).
 */
export const AVISO_ENDERECO_ENTRE_MEMBROS =
  "As pessoas das suas comunidades se conectam direto a este computador, e por isso podem ver o endereço dele na internet.";

/**
 * §17.7 — quando dois computadores não conseguem se ligar direto, um terceiro ligado aos dois leva
 * a chamada entre eles. Aqui se escolhe se este faz isso pelos outros.
 */
export const OPCOES_DE_AJUDA: ReadonlyArray<{ id: AjudaNasChamadas; titulo: string; detalhe: string }> = [
  {
    id: "sala",
    titulo: "Só nas salas em que estou",
    detalhe: "Ajuda quem está na mesma chamada que você.",
  },
  {
    id: "sempre",
    titulo: "Também quando estou fora da sala",
    detalhe: "Ajuda as salas das suas comunidades sempre que o Uniduni estiver aberto e você não estiver invisível.",
  },
  {
    id: "nunca",
    titulo: "Nunca",
    detalhe: "Quem não conseguir se ligar direto depende da ajuda de outra pessoa.",
  },
];

export const AVISO_DA_AJUDA =
  "Quando duas pessoas não conseguem se ligar direto, alguém ligado às duas leva a chamada entre elas. " +
  "Quem leva vê com quem e quando, nunca o que é dito ou mostrado. Usa a sua internet: até 5 GB por dia.";

/**
 * U-26 (`deltas-ux-v2.md`) — não há descoberta em rede local: o produto depende da DHT, e a
 * aba Rede é onde isso fica declarado.
 */
export const AVISO_SEM_DESCOBERTA_LOCAL =
  "Dois computadores na mesma rede local, sem acesso à internet, não se encontram.";

/** O texto do seletor quando "Invisível" está escolhido: o que continua (§8 1.4) e o que não esconde (U-27). */
export const TEXTO_PRESENCA_INVISIVEL = `Você continua recebendo tudo. ${AVISO_INVISIVEL_NA_REDE}`;

/**
 * §24.5 (L-18) — ações com assinatura que não fecha. "Alarme, não defesa": elas já não valeram, e a
 * tela diz o que isso indica.
 */
export function textoAssinaturasInvalidas(n: number): string {
  const oQue =
    n === 1
      ? "Chegou 1 ação com assinatura falsa, e ela não valeu para ninguém."
      : `Chegaram ${n} ações com assinatura falsa, e elas não valeram para ninguém.`;
  return `${oQue} Alguém pode estar usando um Uniduni modificado, ou os dados se corromperam no caminho.`;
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
