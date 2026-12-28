// §17.3 (emenda de 2026-12-06, B52) — a porta de loopback onde o renderer pede relay.
//
// O renderer recebe `turn:127.0.0.1:<porta>` em `iceServers` e o `RTCPeerConnection` aloca
// aqui, em loopback, onde não há NAT, filtro nem prazo de rede. Esta porta não entende TURN:
// ela entrega o datagrama a quem serve — o `MediaServer` do próprio núcleo, ou o do outro
// lado do túnel — e devolve a resposta ao socket do renderer que perguntou. Toda a decisão
// (credencial, alocação, permissão, taxa) continua sendo do `MediaServer` de §17.3.
//
// **Duas respostas são daqui, e só elas.**
//
//   1. **Binding.** O Chromium usa todo servidor TURN UDP também como STUN. Encaminhado, o
//      Binding voltaria com o endereço virtual que quem serve dá a este cliente, e o
//      renderer o anunciaria como `srflx` — um endereço que não leva a lugar nenhum. A
//      resposta é um erro, na hora: sem candidato, e sem espera.
//   2. **O pedido sem resposta.** A conexão com quem serve cai e volta no meio de uma chamada.
//      O pedido que ficou sem resposta espera aqui e sai de novo assim que ela volta
//      (`voltou`): o Chromium sozinho repete cada vez mais espaçado, e a chamada ficaria muda
//      até a próxima vez dele. Uma vaga nova que não vem em `PRAZO_DE_RESPOSTA_MS` recebe
//      508, e a porta é solta. Renovar o que já se tem nunca é recusado daqui: a recusa
//      derruba na hora uma ligação que a volta da conexão salvaria.
//
// **Só loopback.** A socket liga em `127.0.0.1`: nenhuma outra máquina a alcança. Outro
// processo desta máquina alcança, e é por isso que a credencial de curta duração de §17.3
// continua valendo neste trecho — agora por isolamento local, e não de rede.

import dgram from 'node:dgram';

import { BINDING_REQUEST, decode, encodeTurnError, isChannelData, TURN_ALLOCATE, type MediaAddr } from '../l2/relay/stunTurn.ts';

/** Classe de requisição STUN (RFC 5389 §6): os dois bits de classe zerados. */
function ehRequisicao(tipo: number): boolean {
  return (tipo & 0x0110) === 0;
}

/** Quanto um pedido espera a resposta de quem serve. Uma queda mais longa refaz a ligação inteira. */
export const PRAZO_DE_RESPOSTA_MS = 30_000;
/** Pedidos esperando ao mesmo tempo. Uma chamada cheia não chega perto disso. */
const MAX_ESPERANDO = 1_000;

/** Um socket de renderer sem tráfego por este tempo libera o índice que ocupava. */
const INATIVO_MS = 10 * 60_000;
const MAX_CLIENTES = 0xffff;

export type PortaDeTurnLocal = {
  readonly porta: number;
  /** Devolve ao socket do renderer de índice `cliente` o que quem serve respondeu. */
  responder(cliente: number, datagrama: Uint8Array): void;
  /** A conexão com quem serve voltou: o que ficou sem resposta vai de novo, agora. */
  voltou(): void;
  close(): void;
};

export type PortaDeTurnLocalOptions = {
  /** Leva a quem serve o que o cliente `cliente` mandou. `false` quando não há caminho agora. */
  encaminhar(cliente: number, datagrama: Uint8Array): boolean;
  readonly now?: () => number;
  /** Default `PRAZO_DE_RESPOSTA_MS`; a suíte encurta. */
  readonly prazoDeRespostaMs?: number;
};

export async function abrirPortaDeTurnLocal(opts: PortaDeTurnLocalOptions): Promise<PortaDeTurnLocal> {
  const now = opts.now ?? Date.now;
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: false });
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', () => {
      socket.removeListener('error', reject);
      resolve();
    });
  });
  // Um `ICMP port unreachable` de um renderer que fechou não é exceção de programa.
  socket.on('error', () => {});
  // A porta não segura o processo aberto no fechamento (§18.7).
  socket.unref();

  const prazo = opts.prazoDeRespostaMs ?? PRAZO_DE_RESPOSTA_MS;
  /** `txId` (hex) → o pedido que ainda não teve resposta, e até quando se espera por ela. */
  const esperando = new Map<string, { readonly cliente: number; readonly pedido: Uint8Array; readonly prazo: ReturnType<typeof setTimeout> }>();
  const porEndereco = new Map<string, { cliente: number; visto: number }>();
  const porCliente = new Map<number, MediaAddr>();
  let proximo = 1;

  const clienteDe = (addr: MediaAddr): number | null => {
    const chave = `${addr.host}:${addr.port}`;
    const t = now();
    const ja = porEndereco.get(chave);
    if (ja !== undefined) {
      ja.visto = t;
      return ja.cliente;
    }
    if (porCliente.size >= MAX_CLIENTES) {
      for (const [k, v] of porEndereco) {
        if (t - v.visto <= INATIVO_MS) continue;
        porEndereco.delete(k);
        porCliente.delete(v.cliente);
      }
      if (porCliente.size >= MAX_CLIENTES) return null;
    }
    while (porCliente.has(proximo)) proximo = proximo >= MAX_CLIENTES ? 1 : proximo + 1;
    const cliente = proximo;
    proximo = proximo >= MAX_CLIENTES ? 1 : proximo + 1;
    porEndereco.set(chave, { cliente, visto: t });
    porCliente.set(cliente, { host: addr.host, port: addr.port });
    return cliente;
  };

  const enviar = (d: Uint8Array, addr: MediaAddr): void => {
    try {
      socket.send(d, addr.port, addr.host);
    } catch {
      // Socket fechando: perder um datagrama é o comportamento do meio.
    }
  };

  socket.on('message', (data, rinfo) => {
    const de: MediaAddr = { host: rinfo.address, port: rinfo.port };
    if (isChannelData(data)) {
      const cliente = clienteDe(de);
      if (cliente !== null) opts.encaminhar(cliente, data);
      return;
    }
    const dec = decode(data);
    if (dec === null) return;
    if (dec.type === BINDING_REQUEST) {
      enviar(encodeTurnError(dec.type, dec.txId, 400, 'Bad Request'), de);
      return;
    }
    const cliente = clienteDe(de);
    const tx = dec.txId.toString('hex');
    // Retransmissão do mesmo pedido não rearma o prazo: ele conta desde a primeira cópia.
    if (ehRequisicao(dec.type) && !esperando.has(tx)) {
      const recusa = (): void => {
        if (dec.type === TURN_ALLOCATE) enviar(encodeTurnError(dec.type, dec.txId, 508, 'Insufficient Capacity'), de);
      };
      if (cliente === null || esperando.size >= MAX_ESPERANDO) {
        recusa();
        return;
      }
      const relogio = setTimeout(() => {
        esperando.delete(tx);
        recusa();
      }, prazo);
      relogio.unref?.();
      // Antes de encaminhar: quando quem serve é este computador, a resposta vem na mesma hora.
      esperando.set(tx, { cliente, pedido: data, prazo: relogio });
    }
    if (cliente !== null) opts.encaminhar(cliente, data);
  });

  const porta = socket.address().port;
  let fechada = false;
  return {
    porta,
    responder(cliente, datagrama) {
      if (fechada) return;
      const addr = porCliente.get(cliente);
      if (addr === undefined) return;
      if (!isChannelData(datagrama)) {
        const dec = decode(datagrama);
        if (dec !== null) {
          const tx = dec.txId.toString('hex');
          clearTimeout(esperando.get(tx)?.prazo);
          esperando.delete(tx);
        }
      }
      enviar(datagrama, addr);
    },
    voltou() {
      for (const { cliente, pedido } of esperando.values()) opts.encaminhar(cliente, pedido);
    },
    close() {
      if (fechada) return;
      fechada = true;
      for (const { prazo: relogio } of esperando.values()) clearTimeout(relogio);
      esperando.clear();
      porEndereco.clear();
      porCliente.clear();
      try {
        socket.close();
      } catch {
        // já fechada
      }
    },
  };
}
