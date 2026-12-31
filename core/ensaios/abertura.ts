// Mede a reabertura pelo mesmo caminho que a tela usa. O c5 mede a camada de ordem separadamente.
//   node ensaios/abertura.ts [quantidade]
import assert from 'node:assert/strict';
import { ate, Rede } from '../test/helpers/pessoas.ts';
import { formaCasa, manda } from '../test/helpers/comunidade.ts';

const quantidade = Number(process.argv[2] ?? 100_000);
assert.ok(Number.isSafeInteger(quantidade) && quantidade > 0);
const texto = (i: number): string => `Recado ${i} sobre a viagem${i === 1 ? ' de aniversário' : ''}`;
const rede = await Rede.abre();
try {
  const ana = await rede.pessoa('Ana', { semRede: true });
  const casa = await formaCasa(ana, []);
  const { communityId, canal: channelId } = casa;
  const comunidade = () => ana.core.comunidades.de(communityId);
  const inicio = performance.now();
  const lote = 25;
  for (let i = 0; i < quantidade; i += lote) {
    const n = Math.min(lote, quantidade - i);
    await Promise.all(Array.from({ length: n }, (_, j) =>
      ana.pede('message.send', { communityId, channelId, content: texto(i + j + 1) })));
    await ate(`gravar até ${i + n}`, () => comunidade()?.ds.messages.size === i + n);
    // Não manter na memória a cópia dos avisos de todas as mensagens do ensaio.
    ana.avisos.length = 0;
    if ((i + n) % 10_000 === 0) console.error(`${i + n} mensagens gravadas`);
  }
  const gravacaoMs = Math.round(performance.now() - inicio);
  const fim = await ana.fecha();
  assert.equal(fim.pendingOps, 0);
  const de = performance.now();
  await ana.abre();
  await ate('carregar a ordem', () => comunidade()?.ordem.carregado === true, 30_000);
  assert.equal(comunidade()?.ds.messages.size, quantidade);
  const pagina = await ana.textos(communityId, channelId);
  const aberturaMs = Math.round(performance.now() - de);
  assert.equal(pagina.at(-1), texto(quantidade));
  const busca = await ana.pede('query.search', { communityId, query: 'aniversario' });
  assert.ok(JSON.stringify(busca).includes(texto(1)));
  const envio = performance.now();
  await manda(ana, casa, 'Depois de reabrir');
  assert.equal((await ana.textos(communityId, channelId)).at(-1), 'Depois de reabrir');
  const envioMs = Math.round(performance.now() - envio);
  assert.deepEqual(ana.linhas.filter((l) => l.nivel === 'error'), []);
  console.log(JSON.stringify({ quantidade, gravacaoMs, aberturaMs, envioMs }));
  if (quantidade === 100_000) assert.ok(aberturaMs <= 3_000, 'meta de 3 s para reabrir uma comunidade de 100 mil mensagens');
} finally {
  await rede.fecha();
}
