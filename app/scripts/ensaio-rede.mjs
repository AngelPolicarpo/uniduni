/**
 * A chamada e as mensagens em internet ruim: cada tipo de roteador com cada um, gente no celular que só se ouve por quem está
 * em casa, a conexão que cai com a voz dentro, quem troca de rede no meio da conversa, perda, atraso e pouca banda.
 */
import { laboratorio, espera } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';
import { microfone } from './lab/fala.mjs';
import { LINHA, caminhos, falhas, ligacoes, ouve, todosSeOuvem, ve } from './lab/chamada.mjs';

const COMUNIDADE = 'Vale do Código';

await laboratorio('rede', async (lab) => {
  lab.rede.casa('praia');
  lab.rede.casa('serra');
  lab.rede.casa('ilha', 'celular');
  lab.rede.casa('farol', 'celular');
  lab.rede.casa('torre', 'sem');
  const argumentos = [`--use-file-for-fake-audio-capture=${microfone(lab.dir)}`];
  const todos = await Promise.all([['Ana', 'praia'], ['Bia', 'serra'], ['Caio', 'ilha'], ['Duda', 'farol'], ['Eva', 'torre']].map(([nome, casa]) => lab.pessoa(nome, { casa, argumentos })));
  const [ana, bia, caio, duda, eva] = todos;
  const onde = new Map([[ana, 'casa'], [bia, 'casa'], [caio, 'celular'], [duda, 'celular'], [eva, 'sem roteador']]);
  await Promise.all(todos.map((p) => g.criaIdentidade(p)));
  await g.criaComunidade(ana, COMUNIDADE);
  const convite = await g.criaConvite(ana, COMUNIDADE);
  await Promise.all([bia, caio, duda, eva].map((p) => g.entra(p, convite, COMUNIDADE)));
  await g.criaCanal(ana, 'Sala', 'Voz');
  await g.criaCanal(ana, 'Varanda', 'Voz');
  await g.criaCargo(ana, COMUNIDADE, 'Quem mostra', ['Compartilhar tela']);
  await g.daCargo(ana, 'Bia', 'Quem mostra');
  const entram = (quem, sala = 'Sala') => Promise.all(quem.map((p) => g.entraNaVoz(p, sala)));
  const saem = async (quem, compartilhando) => {
    await Promise.all(quem.map((p) => p.clica('button', 'Sair da chamada')));
    if (compartilhando) await compartilhando.clica('button', 'Sair e encerrar');
    await Promise.all(quem.map((p) => p.ate(async () => (await ligacoes(p)).abertas === 0, 'fechar as ligações')));
  };
  const pelo = async (p) => (await caminhos(p)).map((c) => c.tipo).sort().join(', ');

  lab.passo('— cada um com cada um');
  const duplas = [[[ana, bia], [caio, eva]], [[ana, caio], [bia, eva]], [[ana, duda], [bia, caio]], [[ana, eva], [bia, duda]], [[duda, eva]]];
  for (const juntas of duplas) {
    // Quem entra em Sala desloca Varanda na barra lateral. Clique primeiro
    // no canal de baixo, com a lista da rodada anterior já recolhida.
    await Promise.all(todos.map(p => p.naoLe(/ao vivo/i)));
    if (juntas[1]) await entram(juntas[1], 'Varanda');
    await entram(juntas[0]);
    await Promise.all(juntas.map(async dupla => {
      const [a, b] = dupla;
      await lab.fato(`${onde.get(a)} com ${onde.get(b)}`, () => todosSeOuvem(dupla), { ate: 5_000 });
      lab.passo(`        por ${await pelo(a)}`);
      await saem(dupla);
    }));
  }

  lab.passo('— dois no celular');
  await entram([caio, duda]);
  await lab.fato('sem ninguém que ajude, eles não se ligam, e a tela diz', () => Promise.all([caio, duda].map((p) => p.le('Não achamos um caminho entre a sua rede e a das outras pessoas', 40_000))), { ate: 30_000 });
  await entram([ana]);
  await lab.fato('com alguém em casa na sala, os três se ouvem', () => todosSeOuvem([ana, caio, duda], 40_000), { ate: 6_000 });
  await caio.clica('button', 'Ligar câmera');
  await lab.fato('e se veem, também por ela', () => ve(duda, LINHA.camera, 1), { ate: 6_000 });
  await caio.clica('button', 'Desligar câmera');
  await entram([eva]);
  await lab.fato('mais uma pessoa entra', () => todosSeOuvem([ana, caio, duda, eva]), { ate: 5_000 });
  await saem([ana]);
  await lab.fato('quem ajudava sai, e a voz passa por outra', async () => {
    await espera(1_000);
    await todosSeOuvem([caio, duda, eva], 40_000);
  }, { ate: 8_000 });
  await saem([caio, duda, eva]);

  lab.passo('— a conexão que cai com a voz dentro');
  await Promise.all([ana, bia].map((p) => p.avalia('__lab.soRelay = true')));
  await entram([ana, bia, eva]);
  await lab.fato('sem caminho direto, a voz vai pela conexão do Uniduni', () => todosSeOuvem([ana, bia, eva]), { ate: 5_000 });
  lab.confere((await caminhos(ana)).every((c) => c.tipo === 'relay'), 'toda ela', await caminhos(ana));
  let volta = lab.rede.barra('Ana', 'serra', ana.portas());
  await lab.fato('cai a conexão entre as duas, e a voz passa por quem está ligado às duas', async () => {
    await espera(1_200);
    await todosSeOuvem([ana, bia, eva], 40_000);
  }, { ate: 6_000 });
  await g.vaiPara(ana, 'geral');
  await g.vaiPara(bia, 'geral');
  await g.manda(ana, 'você me lê?');
  await lab.fato('o que se escreve também', () => g.mensagem(bia, 'você me lê?'), { ate: 3_000 });
  volta();
  await Promise.all([ana, bia].map((p) => p.avalia('__lab.soRelay = false')));
  await saem([ana, bia, eva]);
  await entram([ana, bia]);
  await todosSeOuvem([ana, bia]);
  lab.confere((await caminhos(ana)).every((c) => c.tipo !== 'relay'), 'com caminho direto, a voz vai por ele', await caminhos(ana));
  volta = lab.rede.barra('Ana', 'serra', ana.portas());
  const semElas = await falhas(ana, 6_000);
  lab.confere(semElas < 2, `e aí a conexão do Uniduni pode cair que ninguém percebe (${semElas.toFixed(1)}% da voz refeita)`);
  volta();

  lab.passo('— mudar de rede no meio da conversa');
  lab.rede.muda('Bia', 'ilha');
  await lab.fato('do Wi-Fi para o celular', () => todosSeOuvem([ana, bia], 40_000), { ate: 9_000 });
  lab.rede.muda('Bia', 'serra');
  await lab.fato('e de volta', () => todosSeOuvem([ana, bia], 40_000), { ate: 6_000 });
  lab.rede.semWifi('Ana');
  await espera(6_000);
  lab.rede.comWifi('Ana');
  await lab.fato('o Wi-Fi da Ana some por 6 s', () => todosSeOuvem([ana, bia], 40_000), { ate: 5_000 });

  lab.passo('— internet ruim');
  await Promise.all([ana, bia].map((p) => g.vaiPara(p, 'geral')));
  const ruins = [
    ['5% de perda e 60 ms de atraso', { atraso: 60, varia: 15, perda: 5 }, 6],
    ['12% de perda', { atraso: 40, varia: 10, perda: 12 }, 12],
    ['300 ms de atraso, como no satélite', { atraso: 300, varia: 30 }, 4],
  ];
  for (const [nome, como, teto] of ruins) {
    lab.rede.qualidade('serra', como);
    await espera(4_000);
    // A mesma janela nas duas pontas. Em 1 s há só cerca de 50 pacotes.
    const perda = await Promise.all([ana, bia].map((p) => falhas(p, 15_000)));
    lab.confere(Math.max(...perda) < teto, `${nome}: a voz continua (${perda.map((n) => n.toFixed(1)).join('% e ')}% refeita, o limite é ${teto}%)`);
    const texto = `com ${nome}`;
    await g.manda(bia, texto);
    await lab.fato('e o que se escreve chega', () => g.mensagem(ana, texto), { ate: 3_500 });
  }
  lab.rede.qualidade('serra', { atraso: 60, varia: 20, perda: 5 });
  for (let i = 1; i <= 20; i++) await g.manda(bia, `linha ${i}`);
  await lab.fato('vinte mensagens seguidas chegam todas, na ordem', async () => {
    await g.mensagem(ana, 'linha 20');
    const lidas = (await ana.texto()).match(/linha \d+/g).join();
    if (lidas !== Array.from({ length: 20 }, (_, i) => `linha ${i + 1}`).join()) throw new Error(lidas);
  }, { ate: 5_000 });
  lab.rede.qualidade('serra', { atraso: 20, mbps: 1 });
  await bia.clica('button', new RegExp('^Expandir chamada'));
  await bia.clica('button', 'Ligar câmera');
  await bia.clica('button', 'Compartilhar tela');
  await bia.clica('button', 'Compartilhar', { dentro: await bia.acha('dialog', 'Compartilhar tela') });
  await ana.clica('button', /^Assistir · Tela de /);
  await lab.fato('com 1 Mbps, a câmera e a tela da Bia chegam', () => Promise.all([ve(ana, LINHA.camera, 1), ve(ana, LINHA.tela, 1)]), { ate: 12_000 });
  await espera(6_000);
  const f = await falhas(ana, 6_000);
  lab.confere(f < 6, `e a voz passa na frente delas (${f.toFixed(1)}% refeita)`);
  lab.rede.qualidade('serra');
  await saem([ana, bia], bia);

  lab.passo('— todos ao mesmo tempo');
  for (let i = 0; i < 3; i++) {
    await entram(todos);
    await lab.fato('os cinco entram juntos e se ouvem', () => todosSeOuvem(todos, 40_000), { ate: 5_000 });
    await saem(todos);
  }
});
