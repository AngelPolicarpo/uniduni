// Um computador de verdade (processo próprio), para o c2 matar no meio da escrita.
//   node scripts/c2-filho.ts <pasta> <nome> <chave|-> <porta> <portas vizinhas,...>
// Fala por linhas no stdout: `pronto`, `gravou <n>` depois que o append voltou.
import net from 'node:net';
import Corestore from 'corestore';
import LocalState from 'autobase/lib/local-state.js';
import { No } from '../src/no.ts';
import { conserto } from '../src/conserto.ts';
import { dorme } from '../src/rede.ts';
import { texto, resumo } from '../src/dump.ts';

const [pasta, nome, chave, porta, viz] = process.argv.slice(2) as [string, string, string, string, string];
const diz = (s: string): void => { process.stdout.write(`${s}\n`); };
conserto.avisa = (q) => diz(`conserto ${q}`);
if (process.env['C2_JANELA'] !== undefined) {
  // Alarga a janela entre as duas gravações do Autobase, para as quedas caírem nela.
  const flush = (LocalState as any).prototype.flush;
  (LocalState as any).prototype.flush = async function (): Promise<void> { await dorme(6); await flush.call(this); await dorme(6); };
}
const n = await No.abre(new Corestore(pasta), { nome, chave: chave === '-' ? null : Buffer.from(chave, 'hex'), ack: 150 });
n.confere = process.env['C2_SEM_CONFERIR'] === undefined;
if (chave === '-' && n.base.local.length === 0) await n.cria();
diz(`pronto ${n.chave.toString('hex')} ${n.base.local.length}`);

// Rede por TCP local. Quem cai é religado; os dois lados comparam o que têm.
const conecta = (s: net.Socket, inicia: boolean): void => {
  const r = n.base.replicate(inicia);
  s.on('error', () => {}); r.on('error', () => {});
  s.pipe(r).pipe(s);
};
net.createServer((s) => conecta(s, false)).listen(Number(porta), '127.0.0.1');
for (const p of viz.split(',').filter(Boolean)) {
  const tenta = (): void => {
    const s = net.connect(Number(p), '127.0.0.1');
    s.on('connect', () => conecta(s, true));
    s.on('error', () => {});
    s.on('close', () => setTimeout(tenta, 120));
  };
  tenta();
}
process.stdin.setEncoding('utf8');
let resto = '';
process.stdin.on('data', (d: string) => {
  resto += d;
  const ls = resto.split('\n');
  resto = ls.pop()!;
  for (const l of ls) void comando(l.split(' '));
});
let escrevendo = false;
let parado = true;
async function comando([c, a]: string[]): Promise<void> {
  try {
    if (c === 'pedido') {
      const { parDe } = await import('../src/no.ts');
      diz(`pedido ${(await n.pedido(parDe('convite-grupo'))).toString('hex')}`);
    } else if (c === 'convida') { await n.convida('grupo'); diz('convidou'); }
    else if (c === 'recebe') { await n.recebe(Buffer.from(a!, 'hex')); diz('recebeu'); }
    else if (c === 'escreve') {
      escrevendo = true;
      parado = false;
      for (let i = Number(a); escrevendo; i++) {
        await n.manda(`${nome}-${i}`);
        if (n.adiantados > 0) { diz(`adiantado ${n.adiantados}`); n.adiantados = 0; }
        diz(`gravou ${i} ${n.base.local.length}`);
        await dorme(Math.random() * 25);
      }
      parado = true;
    } else if (c === 'para') { escrevendo = false; while (!parado) await dorme(5); diz('parou'); }
    else if (c === 'procura') {
      const l = n.base.local;
      let onde = 'não está no registro da pessoa';
      for (let i = 0; i < l.length; i++) { const v = (await l.get(i)).node.value; if (v !== null && Buffer.from(v).includes(Buffer.from(a!)) && !Buffer.from(v).includes(Buffer.from(`${a}0`))) onde = `está no registro da pessoa, posição ${i} de ${l.length}`; }
      diz(`procura ${a} ${onde}`);
    } else if (c === 'hora') { await n.hora(); diz('hora'); }
    else if (c === 'estado') {
      const { decodeEnvelope, decodeOp, decodePayload } = await import('../src/regras.ts');
      const v = n.base.view;
      let e = await n.estado();
      let textos: string[] = [];
      let hash = '';
      // A ordem pode mudar durante a leitura, e aí um registro aparece duas vezes ou nenhuma sem
      // que nada esteja errado: só vale a leitura em que ela ficou parada do começo ao fim.
      for (let vez = 0; vez < 50; vez++) {
        hash = (await n.base.hash()).toString('hex');
        e = await n.estado();
        textos = [];
        try {
          for (let i = 0; i < v.length; i++) {
            const b: Buffer = await v.get(i);
            if (b[32] !== 1) continue;
            const op = decodeOp(decodeEnvelope(b.subarray(33))!.op)!;
            if (op.kind === 1) textos.push((decodePayload('message.send', op.payload) as { content: string }).content);
          }
        } catch { hash = ''; }
        if (hash !== '' && (await n.base.hash()).toString('hex') === hash) break;
        hash = 'mudando';
        await dorme(40);
      }
      diz(`estado ${JSON.stringify({ escreve: n.base.writable, hash, resumo: resumo(e), mensagens: e.ds.messages.size, textos, vista: v.length, firme: v.signedLength, erros: n.erros, tamanho: texto(e).length })}`);
    }
  } catch (err) { diz(`erro ${c} ${(err as Error).message}`); }
}
