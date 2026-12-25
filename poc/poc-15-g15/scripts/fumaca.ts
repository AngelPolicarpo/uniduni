// Um passeio curto pelo protótipo: criar, entrar, conversar, a criadora sumir, banir.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Corestore from 'corestore';
import { No } from '../src/no.ts';
import { ate, dorme, liga } from '../src/rede.ts';
import { resumo } from '../src/dump.ts';

const dir = mkdtempSync(join(tmpdir(), 'g15-'));
const abre = (nome: string, chave: Buffer | null = null): Promise<No> => No.abre(new Corestore(join(dir, nome)), { nome, chave, ack: 100 });
const ana = await abre('ana');
await ana.cria();
const outros = await Promise.all(['bia', 'caio', 'duda'].map((n) => abre(n, ana.chave)));
const [bia, caio, duda] = outros as [No, No, No];
const fios = outros.map((o) => liga(ana, o));
liga(bia, caio); liga(bia, duda); liga(caio, duda);
const convite = await ana.convida('grupo');
for (const o of outros) {
  await ana.recebe(await o.pedido(convite));
  console.log(o.nome, 'pode escrever:', await ate(async () => { await o.base.update(); return o.base.writable; }, 5000));
}
await dorme(800);
const g = async (n: No): Promise<string> => [...(await n.estado()).escritores.values()].filter((p) => p.guardiaoDesde !== null).length + ' guardiões; no Autobase ' + n.base.linearizer.indexers.length;
console.log('antes:', await g(ana));
fios.forEach((f) => f.corta());
await bia.manda('sem a ana'); await caio.manda('também');
console.log('duda vê as duas:', await ate(async () => (await duda.estado()).ds.messages.size === 2, 5000));
console.log('confirmado sem a ana:', await ate(async () => { await duda.base.update(); return duda.base.view.signedLength === duda.base.view.length; }, 5000), duda.base.view.signedLength, duda.base.view.length);
await ana.faz('mod.ban', { targetKey: duda.par.publicKey } as never);
liga(ana, bia); liga(ana, caio);
console.log('duda banida perde a escrita:', await ate(async () => { await duda.base.update(); return !duda.base.writable; }, 5000));
await dorme(500);
const r = await Promise.all([ana, bia, caio].map(async (n) => resumo(await n.estado())));
console.log('mesmo estado nos três:', new Set(r).size === 1, await g(ana), 'erros:', [ana, ...outros].flatMap((n) => n.erros));
rmSync(dir, { recursive: true, force: true });
process.exit(0);
