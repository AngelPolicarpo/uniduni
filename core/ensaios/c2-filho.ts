// Um computador de verdade (processo próprio), para o c2 matar no meio da escrita.
//   node ensaios/c2-filho.ts <pasta> <nome> <chave|-> <porta> <portas vizinhas,...>
// Fala por linhas no stdout: `pronto`, `gravou <n>` depois que o append voltou.
import net from 'node:net';
import { No, hex, naoEscreve, parDe } from './apoio/no.ts';
import { decodeEnvelope, decodeOp, decodePayload } from '../src/l1/opCodec/index.ts';
import { decodifica } from '../src/l1/ordem/index.ts';
import { dorme } from './apoio/rede.ts';
import { texto, resumo } from './apoio/resumo.ts';

const [pasta, nome, chave, porta, viz] = process.argv.slice(2) as [string, string, string, string, string];
const diz = (s: string): void => { process.stdout.write(`${s}\n`); };
const n = await No.abre(pasta, { nome, chave: chave === '-' ? null : Buffer.from(chave, 'hex'), ack: 150 });
// Alarga a janela entre as duas gravações de um corte, para as quedas caírem nela.
if (process.env['C2_JANELA'] !== undefined) n.base.ensaio.janela = () => dorme(12);
for (const k of Object.keys(n.base.fatos)) diz(`conserto ${k}`);
if (chave === '-' && n.base.local.length === 0) await n.cria();
diz(`pronto ${n.chave.toString('hex')} ${n.base.local.length}`);

// Rede por TCP local. Quem cai é religado; os dois lados comparam o que têm.
const conecta = (s: net.Socket, inicia: boolean): void => {
  const r = n.replica(inicia);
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
      diz(`pedido ${(await n.pedido(parDe('convite-grupo'))).toString('hex')}`);
    } else if (c === 'convida') { await n.convida('grupo'); diz('convidou'); }
    else if (c === 'recebe') { await n.recebe(Buffer.from(a!, 'hex')); diz('recebeu'); }
    else if (c === 'escreve') {
      escrevendo = true;
      parado = false;
      for (let i = Number(a); escrevendo; i++) {
        // Logo depois de reabrir, a própria entrada pode ainda não ter sido lida do disco: o app guarda na fila e tenta de novo.
        try { await n.manda(`${nome}-${i}`); } catch (e) { if (!naoEscreve(e)) throw e; i--; await dorme(20); continue; }
        diz(`gravou ${i} ${n.base.local.length}`);
        await dorme(Math.random() * 25);
      }
      parado = true;
    } else if (c === 'para') { escrevendo = false; while (!parado) await dorme(5); diz('parou'); }
    else if (c === 'procura') {
      const l = n.base.local;
      let onde = 'não está no registro da pessoa';
      for (let i = 0; i < l.length; i++) { const v = decodifica(n.writer, i, (await l.get(i))!).valor; if (v.includes(Buffer.from(a!)) && !v.includes(Buffer.from(`${a}0`))) onde = `está no registro da pessoa, posição ${i} de ${l.length}`; }
      diz(`procura ${a} ${onde}`);
    } else if (c === 'hora') { await n.hora(); diz('hora'); }
    else if (c === 'estado') {
      const v = n.view;
      let e = await n.estado();
      let textos: string[] = [];
      let hash = '';
      // A ordem pode mudar durante a leitura, e aí um registro aparece duas vezes ou nenhuma sem
      // que nada esteja errado: só vale a leitura em que ela ficou parada do começo ao fim.
      for (let vez = 0; vez < 50; vez++) {
        hash = hex(n.base.resumo);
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
        if (hash !== '' && hex(n.base.resumo) === hash) break;
        hash = 'mudando';
        await dorme(40);
      }
      diz(`estado ${JSON.stringify({ escreve: n.base.writable, hash, resumo: resumo(e), mensagens: e.ds.messages.size, textos, vista: v.length, firme: v.signedLength, erros: n.erros, tamanho: texto(e).length })}`);
    }
    else if (c === 'confere') diz(`confere ${(await n.base.exclusivo(() => n.view.confere(n.base.firme, texto))) ?? ''}`);
  } catch (err) { diz(`erro ${c} ${(err as Error).message}`); }
}
