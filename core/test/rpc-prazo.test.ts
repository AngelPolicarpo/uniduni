// §20.3 regra 4 + §16.1 (emenda de 2026-12-07) — a recusa de taxa leva o prazo pelo fio.
//
// O quadro de resposta de §16.1 era `{i, ok:false, e}`: a recusa de taxa chegava ao candidato
// sem o prazo, e a tela não tinha o que dizer além de "espere um instante". O campo opcional
// `r` (milissegundos, inteiro) leva o `retryAfterMs` de quem recusa até o `RpcClient`, e daí
// até a IPC, que já o tinha (§15.2).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { RpcClient } from '../src/l3/rpcClient/index.ts';
import { RpcServer } from '../src/l3/rpcServer/index.ts';
import { rpcPair } from './helpers/composition.ts';

describe('§16.1 (emenda de 2026-12-07) — `r` no quadro de recusa', () => {
  it('a recusa com prazo chega com `retryAfterMs`; a sem prazo, sem o campo', async () => {
    const [lado, outro] = rpcPair();
    const server = new RpcServer({ protocol: 'admission', transport: lado });
    server.register('admissionHello', () => ({ code: 'E_RATE_LIMITED', retryAfterMs: 9_999.2 }));
    server.register('inviteResolve', () => ({ code: 'E_INVITE_INVALID' }));
    server.register('inviteRedeem', () => ({ code: 'E_RATE_LIMITED', retryAfterMs: -1 }));
    const client = new RpcClient({ protocol: 'admission', transport: outro, role: 'pre-member' });

    const corpo = Buffer.from('{}');
    assert.deepEqual(await client.call('admissionHello', corpo), { ok: false, code: 'E_RATE_LIMITED', retryAfterMs: 10_000 });
    assert.deepEqual(await client.call('inviteResolve', corpo), { ok: false, code: 'E_INVITE_INVALID' });
    // Prazo que não é prazo não vai ao fio.
    assert.deepEqual(await client.call('inviteRedeem', corpo), { ok: false, code: 'E_RATE_LIMITED' });
  });
});
