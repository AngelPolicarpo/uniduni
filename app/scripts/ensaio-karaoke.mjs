/**
 * A sala em que só fala quem está no palco. A vez acaba no relógio, por vontade de quem canta, de quem modera, ou porque quem
 * cantava sumiu; e a fila segue também quando quem a conduz vai embora.
 */
import { laboratorio, espera } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';
import { energia, ouve } from './lab/chamada.mjs';

const COMUNIDADE = 'Vale do Código';
const TURNO_S = 30;

await laboratorio('karaoke', async (lab) => {
  lab.rede.casa('praia');
  lab.rede.casa('serra');
  lab.rede.casa('ilha', 'celular');
  const todos = await Promise.all([['Ana', 'praia'], ['Bia', 'serra'], ['Caio', 'ilha']].map(([nome, casa]) => lab.pessoa(nome, { casa })));
  const [ana, bia, caio] = todos;
  await Promise.all(todos.map((p) => g.criaIdentidade(p)));
  await g.criaComunidade(ana, COMUNIDADE);
  const convite = await g.criaConvite(ana, COMUNIDADE);
  await Promise.all([bia, caio].map((p) => g.entra(p, convite, COMUNIDADE)));
  await g.criaCanal(ana, 'Palco', 'Voz', { modo: 'Fila (karaokê)', turno: TURNO_S });
  for (const p of todos) await g.entraNaVoz(p, 'Palco');

  /** Espera `quem` estar no palco: todos o ouvem, e ele não ouve ninguém. `null`: o palco está vazio. */
  const noPalco = (quem, ms) => Promise.all(todos.filter((p) => p.aberta).map((p) => ouve(p, quem === null || p === quem ? 0 : 1, ms)));
  const entraNaFila = async (p) => { await p.clica('button', 'Entrar na fila'); await p.acha('button', 'Sair da fila'); };

  lab.passo('— a vez de cada um');
  await lab.fato('com o palco vazio, ninguém se ouve', () => noPalco(null), { ate: 3_000 });
  await entraNaFila(bia);
  await lab.fato('a Bia entra na fila e já está no palco', () => noPalco(bia), { ate: 1_500 });
  const comecou = Date.now();
  await lab.fato('quem espera não tem como falar', () => caio.acha('button', 'Aguardando sua vez na fila'), { ate: 1_000 });
  await entraNaFila(caio);
  await entraNaFila(ana);
  await noPalco(caio, (TURNO_S + 10) * 1_000);
  const durou = (Date.now() - comecou) / 1_000;
  lab.confere(durou > TURNO_S - 1.5 && durou < TURNO_S + 3, `a vez da Bia acaba no relógio e passa ao Caio (${durou.toFixed(1)} s)`);
  await caio.clica('button', 'Sair da fila');
  await lab.fato('o Caio deixa o palco, e é a vez da Ana', () => noPalco(ana), { ate: 1_500 });
  const quieto = await energia(bia);
  await ana.clica('button', 'Modo Música (áudio do computador)');
  await lab.fato('ela canta com música', () => bia.ate(async () => (await energia(bia)) > quieto + 0.02, 'a música chegar'), { ate: 6_000 });
  await ana.clica('button', 'Desligar Modo Música');

  lab.passo('— quem modera');
  await entraNaFila(bia);
  await entraNaFila(caio);
  await ana.clica('button', 'Dar a vez a Caio');
  await lab.fato('a Ana passa o Caio na frente', () => noPalco(caio), { ate: 1_500 });
  await ana.clica('button', 'Somar 1 minuto ao turno');
  await lab.fato('e lhe dá mais um minuto', () => ana.le(/1:2\d/), { ate: 2_000 });
  await ana.clica('button', 'Pular a vez');
  await lab.fato('pula a vez, e é a da Bia', () => noPalco(bia), { ate: 1_500 });

  lab.passo('— quando alguém some');
  await entraNaFila(caio);
  lab.rede.cai('serra');
  await lab.fato('a internet da Bia cai no palco, e a vez passa ao Caio', () => Promise.all([ouve(ana, 1, 60_000), caio.ate(async () => !(await caio.texto()).includes('na fila'), 'a vez do Caio', 60_000)]), { ate: 45_000 });
  lab.rede.volta('serra');
  await lab.fato('ela volta e ouve quem canta', () => noPalco(caio, 20_000), { ate: 8_000 });
  await entraNaFila(bia);
  const saiu = await ana.fecha();
  lab.confere(saiu.codigo === 0, `quem conduzia a fila fecha o app (${saiu.ms} ms)`, saiu);
  await lab.fato('o Caio continua no palco', async () => { await espera(1_500); await noPalco(caio); }, { ate: 3_500 });
  await caio.clica('button', 'Sair da fila');
  await lab.fato('e a fila segue: é a vez da Bia', () => noPalco(bia), { ate: 1_500 });
});
