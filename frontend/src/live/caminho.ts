/**
 * Por onde passa a ligação entre duas pessoas: os servidores que ajudam a achar o caminho, o que o
 * navegador escolheu e, quando não há nenhum, o que dizer. Aqui só se fazem contas sobre o que o
 * navegador informa; quem mexe na ligação é `par.ts`.
 *
 * Os caminhos são três, do melhor para o pior: direto de um computador ao outro; pela conexão que o
 * Uniduni já mantém entre os dois; e por alguém da comunidade ligado aos dois. O navegador conhece os
 * dois últimos como `relay`, sempre num endereço deste computador (`turn:127.0.0.1`).
 */

/** Um servidor para achar o caminho, como o núcleo o entrega. */
export type Servidor = RTCIceServer & {
  /** De fora do Uniduni: quem o opera vê o endereço de internet de quem pergunta. */
  readonly terceiro?: boolean;
  /** De alguém que não é nenhuma das duas pontas: quem está ajudando. */
  readonly ajuda?: string;
  /** Não há conexão com o computador que serve por aqui: só vale quando ela vier. */
  readonly espera?: true;
};

export function urlsDe(s: Pick<RTCIceServer, "urls">): readonly string[] {
  return typeof s.urls === "string" ? [s.urls] : s.urls;
}

/**
 * `max-bundle`: voz, câmera, tela e som da tela vão por um caminho só. Na política padrão o
 * navegador procura um caminho para cada uma até o outro lado responder: 40 candidatos em vez de 10,
 * medido neste Electron. Ela vai em toda troca de configuração, porque omiti-la é pedir a padrão.
 */
export function configuracaoDaConexao(servidores: readonly Servidor[]): RTCConfiguration {
  return {
    iceServers: servidores.map(({ urls, username, credential }) => ({
      urls,
      ...(username === undefined ? {} : { username }),
      ...(credential === undefined ? {} : { credential }),
    })),
    bundlePolicy: "max-bundle",
  };
}

/**
 * Os servidores por onde começar, e se ficou algum de fora. O navegador pergunta a todos os que
 * recebe, ao mesmo tempo: para um de fora só ver o endereço de alguém quando for preciso, ele não
 * pode estar na lista antes disso. Sem um da própria comunidade a quem perguntar, não há o que
 * esperar, e vão todos.
 */
export function paraComecar(servidores: readonly Servidor[]): { readonly lista: readonly Servidor[]; readonly faltam: boolean } {
  const daqui = servidores.filter((s) => s.terceiro !== true);
  const podemDizer = daqui.some((s) => urlsDe(s).some((u) => /^stuns?:/i.test(u)));
  return daqui.length < servidores.length && podemDizer
    ? { lista: daqui, faltam: true }
    : { lista: servidores, faltam: false };
}

/** O caminho em uso numa ligação. */
export interface Caminho {
  /** `host`, `srflx` ou `prflx` é direto; `relay` passa pela conexão do Uniduni. */
  readonly tipo: string;
  /** Quem ajuda, se ele passa pelo computador de alguém que não é nenhuma das duas pontas. */
  readonly ajuda: string | null;
  /** Quantas vezes o outro lado já respondeu por ele: o navegador pergunta a cada dois ou três segundos. */
  readonly respostas: number;
}

const lugarDe = (url: string): string => url.replace(/^turns?:/i, "").split("?")[0] ?? "";

/**
 * Quem ajuda, por onde atende. A lista nova diz de quem é cada lugar que está nela; os que saíram continuam de quem eram,
 * porque numa procura nova o caminho de antes segue em uso até haver outro.
 */
export function anotaQuemAjuda(ajudam: Map<string, string>, servidores: readonly Servidor[]): void {
  for (const s of servidores) {
    for (const lugar of urlsDe(s).map(lugarDe)) {
      if (s.ajuda === undefined) ajudam.delete(lugar);
      else ajudam.set(lugar, s.ajuda);
    }
  }
}

/**
 * O caminho que o navegador escolheu, ou `null` se ainda não há. As duas pontas de um caminho `relay`
 * estão sempre no mesmo servidor, então basta saber de quem é o meu lado dele.
 */
export function caminhoEscolhido(relatorio: RTCStatsReport, ajudam: ReadonlyMap<string, string>): Caminho | null {
  type Linha = RTCStats & Record<string, unknown>;
  const linhas = new Map<string, Linha>();
  relatorio.forEach((x) => {
    linhas.set((x as Linha).id, x as Linha);
  });
  let escolhido: Linha | undefined;
  for (const x of linhas.values()) {
    const id = x.type === "transport" ? x["selectedCandidatePairId"] : undefined;
    if (typeof id === "string") escolhido = linhas.get(id) ?? escolhido;
  }
  if (escolhido === undefined) {
    for (const x of linhas.values()) {
      if (x.type === "candidate-pair" && x["state"] === "succeeded" && x["nominated"] === true) escolhido = x;
    }
  }
  const meu = linhas.get(String(escolhido?.["localCandidateId"]));
  const tipo = meu?.["candidateType"];
  if (typeof tipo !== "string") return null;
  const url = meu?.["url"];
  const ajuda = tipo === "relay" && typeof url === "string" ? (ajudam.get(lugarDe(url)) ?? null) : null;
  return { tipo, ajuda, respostas: Number(escolhido?.["responsesReceived"]) || 0 };
}

/**
 * O que um envio mede. A perda vem de quem recebe (`remote-inbound-rtp`): do lado de quem manda,
 * tudo o que saiu parece ter chegado. Os contadores são desde o começo; a conta por intervalo é de
 * quem guarda a leitura anterior.
 */
export function leituraDeSaida(
  relatorio: RTCStatsReport,
): { rttMs: number; perdidosAcumulados: number; enviadosAcumulados: number } | null {
  let rttMs: number | null = null;
  let perdidos: number | null = null;
  let enviados = 0;
  relatorio.forEach((entrada) => {
    const s = entrada as RTCStats & Record<string, unknown>;
    if (s.type === "remote-inbound-rtp") {
      if (typeof s["roundTripTime"] === "number") rttMs = s["roundTripTime"] * 1000;
      if (typeof s["packetsLost"] === "number") perdidos = s["packetsLost"];
    }
    if (s.type === "outbound-rtp" && typeof s["packetsSent"] === "number") enviados = s["packetsSent"];
  });
  if (rttMs === null && perdidos === null) return null;
  return { rttMs: rttMs ?? 0, perdidosAcumulados: perdidos ?? 0, enviadosAcumulados: enviados };
}

/** O que se sabe de uma chamada que ainda não ligou a ninguém. */
export interface ObservacaoDaChamada {
  /** Este computador achou algum endereço por onde ser alcançado. */
  readonly temRede: boolean;
  /** Alguém respondeu: as duas pontas já se falaram, e o que falta é o caminho. */
  readonly respondeu: boolean;
}

export interface MotivoDaFalha {
  readonly codigo: "sem-rede" | "sem-resposta" | "sem-caminho";
  readonly texto: string;
}

/** Por que a chamada não ligou a ninguém, e o que dá para fazer. O Uniduni segue tentando. */
export function motivoDaFalha(o: ObservacaoDaChamada): MotivoDaFalha {
  if (!o.temRede) {
    return {
      codigo: "sem-rede",
      texto: "Este computador está sem rede, ou a rede não deixa fazer chamadas. O Uniduni continua tentando.",
    };
  }
  if (!o.respondeu) {
    return {
      codigo: "sem-resposta",
      texto: "Ninguém da chamada respondeu ainda. O Uniduni continua tentando.",
    };
  }
  return {
    codigo: "sem-caminho",
    texto:
      "Não achamos um caminho entre a sua rede e a das outras pessoas, o que é comum em rede de " +
      "celular, de empresa e de escola. O Uniduni continua tentando; em outra rede pode funcionar.",
  };
}
