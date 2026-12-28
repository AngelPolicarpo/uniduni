// §17.3 (emenda de 2026-12-06, B52) — o túnel do relay de mídia sobre a conexão que JÁ
// atravessa.
//
// **Por que existe.** A replicação atravessa NAT e CGNAT entre operadoras e a mídia não
// (§80, §99): o `hyperdht` fura o NAT dos DOIS lados ao mesmo tempo, enquanto o pedido de
// relay do WebRTC chega não solicitado, por uma socket nova, e o NAT o descarta. Entre quem está
// na mesma sala, e entre os dois lados de uma conversa direta, o produto já mantém uma conexão
// autenticada por Noise que atravessou. Este módulo leva os datagramas do TURN por ela.
//
// **Por que datagrama, e não `Protomux`.** O `Protomux` vive no fluxo da conexão, que é
// confiável e ordenado: um pacote de áudio perdido seguraria todos os que vêm atrás dele, e
// a chamada travaria em vez de perder um pedaço. O `secret-stream` oferece, na MESMA conexão,
// datagrama cifrado e não confiável (`trySend`/`message`) — o comportamento do UDP que a
// mídia em tempo real espera. Medido em 2026-12-06 sobre a DHT local: MTU informado de 1200
// bytes, e mensagens de até 1400 bytes entregues em loopback.
//
// **O quadro.** `[tipo:1][cliente:2][datagrama]`. `tipo` diz o sentido (do cliente para quem
// serve, ou de volta) e é também a versão: um tipo desconhecido é descartado em silêncio, como
// o resto do que chega por um canal não confiável. `cliente` é o índice que a porta de
// loopback de quem usa deu ao socket do renderer — é o que deixa a resposta voltar ao mesmo
// `RTCPeerConnection` sem que o endereço real dele atravesse a rede.
//
// **Quem autoriza.** Ninguém aqui. O que chega é entregue ao `MediaServer` de quem serve, que
// exige a credencial de §17.3 como exigiria de qualquer cliente; o túnel só acrescenta a chave
// que o Noise autenticou, e o `MediaServer` passa a exigir que a credencial seja DELA.

import type { SwarmConnection } from '../l0/swarm/ports.ts';

/** Do renderer de quem usa para o `MediaServer` de quem serve. */
const PARA_QUEM_SERVE = 0x54; // 'T'
/** Do `MediaServer` de quem serve de volta ao renderer de quem usa. */
const PARA_QUEM_USA = 0x74; // 't'

const CABECALHO = 3;

export type OuvinteDoTunel = (chaveHex: string, cliente: number, datagrama: Uint8Array) => void;

export type TunelDeMidia = {
  /** Lado de quem usa: leva ao núcleo `chaveHex` o que o cliente `cliente` mandou. `false` sem conexão. */
  paraQuemServe(chaveHex: string, cliente: number, datagrama: Uint8Array): boolean;
  /** Lado de quem serve: devolve ao núcleo `chaveHex` a resposta para o cliente `cliente`. */
  paraQuemUsa(chaveHex: string, cliente: number, datagrama: Uint8Array): boolean;
  /** Lado de quem serve: o que chega de quem usa. Um ouvinte só — é o `MediaHost`. */
  aoChegarDeQuemUsa(ouvinte: OuvinteDoTunel | null): void;
  /** Lado de quem usa: o que volta de quem serve. Um ouvinte só — as portas de loopback. */
  aoChegarDeQuemServe(ouvinte: OuvinteDoTunel | null): void;
  /** Há uma conexão nova com aquela chave, ou a última caiu. */
  aoMudar(ouvinte: ((chaveHex: string, ligado: boolean) => void) | null): void;
  conectado(chaveHex: string): boolean;
  close(): void;
};

type Viva = { readonly conn: SwarmConnection; readonly enviar: (d: Uint8Array) => void };

export function enquadrar(tipo: number, cliente: number, datagrama: Uint8Array): Uint8Array {
  const q = new Uint8Array(CABECALHO + datagrama.byteLength);
  q[0] = tipo;
  q[1] = (cliente >>> 8) & 0xff;
  q[2] = cliente & 0xff;
  q.set(datagrama, CABECALHO);
  return q;
}

export function criarTunelDeMidia(swarm: { onConexao(l: (conn: SwarmConnection) => void): () => void }): TunelDeMidia {
  /** Chave do par → conexões vivas com ela, a mais nova por último. */
  const vivas = new Map<string, Viva[]>();
  let deQuemUsa: OuvinteDoTunel | null = null;
  let deQuemServe: OuvinteDoTunel | null = null;
  let aoMudar: ((chaveHex: string, ligado: boolean) => void) | null = null;
  /**
   * Os ouvintes de datagrama das conexões VIVAS. Era uma lista que só crescia: cada conexão
   * que caía deixava o seu `off` aqui — e, com ele, o stream morto preso até o processo acabar
   * (emenda de 2026-12-07). A conexão que sai leva o seu.
   */
  const desligar = new Set<() => void>();

  const enviar = (chaveHex: string, tipo: number, cliente: number, datagrama: Uint8Array): boolean => {
    const lista = vivas.get(chaveHex);
    const v = lista?.[lista.length - 1];
    if (v === undefined) return false;
    v.enviar(enquadrar(tipo, cliente, datagrama));
    return true;
  };

  const offConexao = swarm.onConexao((conn) => {
    const canal = conn.datagramas;
    if (canal === undefined) return;
    const chave = conn.remotePublicKeyHex;
    const viva: Viva = { conn, enviar: (d) => canal.enviar(d) };
    const lista = vivas.get(chave) ?? [];
    lista.push(viva);
    vivas.set(chave, lista);
    const off = canal.aoReceber((q) => {
      if (q.byteLength < CABECALHO) return;
      const cliente = (q[1]! << 8) | q[2]!;
      const datagrama = q.subarray(CABECALHO);
      if (q[0] === PARA_QUEM_SERVE) deQuemUsa?.(chave, cliente, datagrama);
      else if (q[0] === PARA_QUEM_USA) deQuemServe?.(chave, cliente, datagrama);
    });
    const sair = (): void => {
      off();
      desligar.delete(off);
      const restantes = (vivas.get(chave) ?? []).filter((x) => x !== viva);
      if (restantes.length > 0) {
        vivas.set(chave, restantes);
        return;
      }
      vivas.delete(chave);
      aoMudar?.(chave, false);
    };
    conn.stream.once('close', sair);
    desligar.add(off);
    aoMudar?.(chave, true);
  });

  return {
    paraQuemServe: (chave, cliente, d) => enviar(chave, PARA_QUEM_SERVE, cliente, d),
    paraQuemUsa: (chave, cliente, d) => enviar(chave, PARA_QUEM_USA, cliente, d),
    aoChegarDeQuemUsa: (o) => {
      deQuemUsa = o;
    },
    aoChegarDeQuemServe: (o) => {
      deQuemServe = o;
    },
    aoMudar: (o) => {
      aoMudar = o;
    },
    conectado: (chave) => (vivas.get(chave)?.length ?? 0) > 0,
    close: () => {
      offConexao();
      for (const off of [...desligar]) off();
      desligar.clear();
      vivas.clear();
      deQuemUsa = null;
      deQuemServe = null;
      aoMudar = null;
    },
  };
}
