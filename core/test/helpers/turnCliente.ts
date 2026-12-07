// Um cliente TURN escrito à mão, sobre UDP de verdade — o que o `TurnPort` do Chromium faz,
// na medida do que os testes do relay pelo túnel (§17.3, emenda de 2026-12-06) precisam.

import assert from 'node:assert/strict';
import dgram from 'node:dgram';

import {
  TURN_ALLOCATE,
  TURN_CHANNEL_BIND,
  TURN_CREATE_PERMISSION,
  TURN_SEND,
  addMessageIntegrity,
  decode,
  encodeTurnRequest,
  longTermKey,
  randomTxId,
  type DecodedStun,
  type MediaAddr,
  type TurnCredential,
} from '../../src/l2/communityHost/stunTurn.ts';

/** Quem fecha os sockets abertos aqui: o `after` de cada arquivo. */
export const socketsAbertos: Array<() => void> = [];

const ATTR_USERNAME = 0x0006;
const ATTR_CHANNEL_NUMBER = 0x000c;
const ATTR_XOR_PEER = 0x0012;
const ATTR_DATA = 0x0013;
const ATTR_REALM = 0x0014;
const ATTR_NONCE = 0x0015;
const ATTR_REQUESTED_TRANSPORT = 0x0019;
export const REALM = 'comunidade';

export function xorPeer(addr: MediaAddr): Buffer {
  const v = Buffer.alloc(8);
  v[1] = 0x01;
  v.writeUInt16BE(addr.port ^ 0x2112, 2);
  const ip = addr.host.split('.').map((s) => Number.parseInt(s, 10));
  for (let i = 0; i < 4; i++) v[4 + i] = ip[i]! ^ [0x21, 0x12, 0xa4, 0x42][i]!;
  return v;
}

export type Cliente = {
  readonly recebidos: Buffer[];
  /** Manda e espera a resposta com o mesmo `txId`. */
  pedir(msg: Buffer, prazoMs?: number): Promise<DecodedStun>;
  enviar(msg: Buffer): void;
  /** Espera um datagrama que satisfaça `pred`, entre os que já chegaram ou os próximos. */
  aguardar(pred: (d: Buffer) => boolean, prazoMs?: number): Promise<Buffer>;
};

export async function cliente(porta: number, host = '127.0.0.1'): Promise<Cliente> {
  const s = dgram.createSocket('udp4');
  await new Promise<void>((r) => s.bind(0, '127.0.0.1', r));
  socketsAbertos.push(() => {
    try {
      s.close();
    } catch {
      /* já fechada */
    }
  });
  const recebidos: Buffer[] = [];
  const ouvintes = new Set<(d: Buffer) => void>();
  s.on('message', (d) => {
    recebidos.push(d);
    for (const o of ouvintes) o(d);
  });
  const enviar = (msg: Buffer): void => {
    s.send(msg, porta, host);
  };
  const aguardar = (pred: (d: Buffer) => boolean, prazoMs = 2_000): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const ja = recebidos.find(pred);
      if (ja !== undefined) return resolve(ja);
      const t = setTimeout(() => {
        ouvintes.delete(o);
        reject(new Error(`nada chegou em ${prazoMs} ms`));
      }, prazoMs);
      const o = (d: Buffer): void => {
        if (!pred(d)) return;
        clearTimeout(t);
        ouvintes.delete(o);
        resolve(d);
      };
      ouvintes.add(o);
    });
  return {
    recebidos,
    enviar,
    aguardar,
    pedir: async (msg, prazoMs) => {
      const tx = msg.subarray(8, 20);
      const p = aguardar((d) => d.length >= 20 && d.subarray(8, 20).equals(tx), prazoMs);
      enviar(msg);
      return decode(await p)!;
    },
  };
}

/** Um cliente TURN com uma credencial: o desafio, o Allocate e o que vem depois. */
export async function clienteTurn(porta: number, cred: TurnCredential, host = '127.0.0.1') {
  const c = await cliente(porta, host);
  let nonce = '';
  const autenticado = (type: number, attrs: Array<{ type: number; value: Buffer }>): Buffer =>
    addMessageIntegrity(
      encodeTurnRequest(type, randomTxId(), [
        { type: ATTR_USERNAME, value: Buffer.from(cred.username, 'utf8') },
        { type: ATTR_REALM, value: Buffer.from(REALM, 'utf8') },
        { type: ATTR_NONCE, value: Buffer.from(nonce, 'utf8') },
        ...attrs,
      ]),
      longTermKey(cred.username, REALM, cred.password),
    );
  const transporte = { type: ATTR_REQUESTED_TRANSPORT, value: Buffer.from([17, 0, 0, 0]) };
  return {
    c,
    /** Desafio + Allocate autenticado. Devolve a resposta do segundo. */
    async alocar(): Promise<DecodedStun> {
      const desafio = await c.pedir(encodeTurnRequest(TURN_ALLOCATE, randomTxId(), [transporte]));
      assert.equal(desafio.errorCode, 401, 'o primeiro Allocate é desafiado');
      nonce = desafio.nonce ?? '';
      return c.pedir(autenticado(TURN_ALLOCATE, [transporte]));
    },
    permitir(peer: MediaAddr): Promise<DecodedStun> {
      return c.pedir(autenticado(TURN_CREATE_PERMISSION, [{ type: ATTR_XOR_PEER, value: xorPeer(peer) }]));
    },
    canal(numero: number, peer: MediaAddr): Promise<DecodedStun> {
      const n = Buffer.alloc(4);
      n.writeUInt16BE(numero, 0);
      return c.pedir(
        autenticado(TURN_CHANNEL_BIND, [
          { type: ATTR_CHANNEL_NUMBER, value: n },
          { type: ATTR_XOR_PEER, value: xorPeer(peer) },
        ]),
      );
    },
    /**
     * Send indication como o libwebrtc a monta (`TurnEntry::Send`): só `XOR-PEER-ADDRESS` e
     * `DATA`, **sem** MESSAGE-INTEGRITY — RFC 5766 §10, quem a identifica é o 5-tupla. É a
     * forma que as verificações ICE pelo relay usam, e a que a fase 7 descartava.
     */
    enviarPara(peer: MediaAddr, dado: Buffer): void {
      c.enviar(
        encodeTurnRequest(TURN_SEND, randomTxId(), [
          { type: ATTR_XOR_PEER, value: xorPeer(peer) },
          { type: ATTR_DATA, value: dado },
        ]),
      );
    },
  };
}

