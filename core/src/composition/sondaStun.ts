// §15.4 `diag.run` — a sonda STUN sobre a socket de §17.3.
//
// **O que este arquivo deixou de ter (emenda de 2026-12-06, B52).** Ele abria a porta
// relayada de cada alocação TURN como uma socket nova na internet, descobria o mapeamento
// externo dela por um STUN de terceiro e furava o NAT do host com um datagrama de 1 byte. Era
// a decisão de 2026-08-28 para um relay alcançado pelo endereço público — e esse relay nunca
// foi anunciado por padrão, porque o pedido chegava não solicitado e o NAT de quem hospeda o
// descartava. O relay passou a ser pedido em loopback e levado pela conexão que a replicação
// já mantém (`tunelDeMidia.ts`), e a porta relayada passou a ser interna ao `MediaHost`: o
// repasse entre duas alocações não sai pela rede. Sobra aqui a sonda de `diag.run`.

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import {
  BINDING_SUCCESS,
  decode,
  encodeBindingRequest,
  randomTxId,
  type MediaAddr,
} from '../l2/communityHost/stunTurn.ts';

/** `stun:host:porta` → endereço; `null` para o que o parser de §17.2 não reconhece. */
export function enderecoDoStun(url: string): MediaAddr | null {
  const m = /^stuns?:(?:\/\/)?\[?([^\]/?#]+?)\]?(?::(\d+))?$/i.exec(url.trim());
  if (m === null) return null;
  const host = m[1];
  if (host === undefined || host.length === 0) return null;
  return { host, port: m[2] === undefined ? 3478 : Number.parseInt(m[2], 10) };
}

// ─── §15.4 `diag.run` — a sonda STUN sobre a socket real (B11) ──────────────────────────

/** O UDX só manda para IP. IPv4, como a socket (§17.3, `B51`). */
async function ipDe(host: string): Promise<string> {
  return isIP(host) !== 0 ? host : (await lookup(host, { family: 4 })).address;
}

/**
 * Manda um Binding RFC 5389 pela socket de §17.3 — **a mesma** que o UDX usa e que o par do
 * outro lado alcança — e resolve `true` se a resposta voltar no prazo.
 *
 * A socket importa. "O STUN responde a esta máquina" e "o STUN responde à socket que
 * carrega a minha mídia" são afirmações diferentes, e só a segunda diz algo sobre a chamada
 * que vai acontecer: é o mapeamento DESTA socket que vira candidato `srflx`.
 *
 * Vale para quem hospeda e para quem não hospeda: a sonda instala o próprio classificador
 * por cima do que estiver na socket e o retira ao terminar. Nunca rejeita — §15.4 não
 * cataloga erro para `diag.run`, e o desfecho de falha é o pior caso (`false`).
 *
 * O servidor padrão é um nome, e ia assim para a socket: a sonda falhava em toda instalação, e o
 * diagnóstico tomava por "sem internet" quem estava atrás de CGNAT (emenda de 2026-12-24). A
 * resolução corre dentro do mesmo prazo.
 */
export async function sondarStun(
  tap: {
    send(datagram: Uint8Array, addr: MediaAddr): void;
    tap(handler: (data: Buffer, addr: { host: string; port: number }) => boolean): () => void;
  },
  stunServers: readonly string[],
  timeoutMs = 2_000,
): Promise<boolean> {
  const servidor = stunServers.map(enderecoDoStun).find((a): a is MediaAddr => a !== null);
  if (servidor === undefined) return false;

  const txId = randomTxId();
  return new Promise<boolean>((resolve) => {
    let pronto = false;
    const terminar = (ok: boolean): void => {
      if (pronto) return;
      pronto = true;
      clearTimeout(timer);
      desinstalar();
      resolve(ok);
    };
    const timer = setTimeout(() => terminar(false), timeoutMs);
    timer.unref?.();
    // `true` consome o datagrama; `false` devolve ao que já estava na socket (o
    // `MediaServer` do host, quando ele existe, e depois dele o próprio DHT).
    const desinstalar = tap.tap((data) => {
      const dec = decode(data);
      if (dec === null || dec.type !== BINDING_SUCCESS || !dec.txId.equals(txId)) return false;
      terminar(dec.xorMapped !== undefined);
      return true;
    });
    ipDe(servidor.host)
      .then((host) => {
        if (!pronto) tap.send(encodeBindingRequest(txId), { host, port: servidor.port });
      })
      .catch(() => terminar(false));
  });
}
