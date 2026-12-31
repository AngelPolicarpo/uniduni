/**
 * A sala em que só fala quem está no palco. A vez acaba no relógio, por vontade de quem canta, de quem modera, ou porque quem
 * cantava sumiu; e a fila segue também quando quem a conduz vai embora.
 */
import { laboratorio, espera } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';
import { confereMusica, ouve } from './lab/chamada.mjs';

const COMUNIDADE = 'Vale do Código';
const TURNO_S = 30;

await laboratorio('karaoke', async (lab) => {
  lab.rede.casa('praia');
  lab.rede.casa('serra');
  lab.rede.casa('ilha', 'celular');
  const todos = await Promise.all([['Ana', 'praia'], ['Bia', 'serra'], ['Caio', 'ilha']].map(([nome, casa]) => lab.pessoa(nome, { casa })));
  const [ana, bia, caio] = todos;
  await Promise.all(todos.map(async (p) => {
    await p.tamanhoDaTela(1360, 770);
    await g.criaIdentidade(p);
  }));
  await g.criaComunidade(ana, COMUNIDADE);
  const convite = await g.criaConvite(ana, COMUNIDADE);
  await Promise.all([bia, caio].map((p) => g.entra(p, convite, COMUNIDADE)));
  await g.criaCanal(ana, 'Palco', 'Voz', { modo: 'Fila (karaokê)', turno: TURNO_S });
  for (const p of todos) await g.entraNaVoz(p, 'Palco');

  /** Espera `quem` estar no palco: todos o ouvem, e ele não ouve ninguém. `null`: o palco está vazio. */
  const noPalco = (quem, ms) => Promise.all(todos.filter((p) => p.aberta).map((p) => ouve(p, quem === null || p === quem ? 0 : 1, ms)));
  const entraNaFila = async (p) => { await p.clica('button', 'Entrar na fila'); await p.acha('button', /^(Passar a vez|Sair da fila)$/); };

  lab.passo('— a vez de cada um');
  await lab.fato('com o palco vazio, ninguém se ouve', () => noPalco(null), { ate: 3_000 });
  await entraNaFila(bia);
  await lab.fato('a Bia entra na fila e já está no palco', () => noPalco(bia), { ate: 1_500 });
  const comecou = Date.now();
  await lab.fato('quem espera não tem como falar', () => caio.acha('button', 'Aguardando sua vez na fila'), { ate: 1_000 });
  await entraNaFila(caio);
  await entraNaFila(ana);
  await lab.fato('a plateia reage sem disputar o microfone', async () => {
    await caio.clica('button', 'Aplausos');
    await ana.ate(() => ana.avalia('!!document.querySelector(\'[data-reacao="👏"]\')'), 'aplausos do Caio');
  }, { ate: 3_000 });
  await lab.fato('o chat chega a quem está na chamada e preserva o rascunho ao trocar de painel', async () => {
    for (const p of [caio, ana]) await p.clica('button', 'Chat do karaokê');
    await caio.digita('Boa, Bia!');
    await caio.tecla('Enter');
    await ana.le('Boa, Bia!');
    lab.confere(await ana.avalia(`(() => {
      const lista = document.querySelector('[aria-label="Mensagens do karaokê"]');
      const primeira = lista.querySelector('[data-mensagem]');
      const distancia = lista.getBoundingClientRect().bottom - primeira.getBoundingClientRect().bottom;
      return distancia >= 0 && distancia <= 18 && !document.body.innerText.includes('80 mensagens');
    })()`), 'a primeira mensagem fica junto ao campo de escrita');
    lab.confere(await ana.avalia(`(() => {
      const topo = document.querySelector('[aria-label="Fila do karaokê"]').closest('header');
      const palco = document.querySelector('[aria-label="Palco do karaokê"]');
      const rodape = document.querySelector('[aria-label="Controles da chamada"]');
      return !!topo?.querySelector('[aria-label="Sair da fila"]') &&
        rodape.getBoundingClientRect().top - palco.getBoundingClientRect().bottom <= 16;
    })()`), 'as duas ações ficam no cabeçalho e o palco ocupa a altura liberada');
    await ana.digita('Muito bom');
    await ana.clica('button', 'Fila do karaokê');
    await ana.clica('button', 'Chat do karaokê');
    await ana.ate(() => ana.avalia('document.activeElement.value === "Muito bom"'), 'rascunho');
    await ana.tecla('Escape');
    await ana.some('button', 'Fechar Chat do karaokê');
    await caio.clica('button', 'Fechar Chat do karaokê');
  }, { ate: 4_000 });
  let tempoEmPausa = 0;
  await lab.fato('a moderação reordena e pausa a vez atual em todos os computadores', async () => {
    await ana.clica('button', 'Fila do karaokê');
    await ana.clica('button', 'Opções de Caio na fila');
    await ana.clica('menuitem', 'Descer na fila');
    await caio.le('Você é o nº 2 da fila');
    await ana.clica('button', 'Opções de Caio na fila');
    await ana.clica('menuitem', 'Subir na fila');
    await caio.le('Você é o nº 1 da fila');
    const marcacao = () => Promise.all(todos.map((p) => p.avalia(`(() => {
      const palco = document.querySelector('[aria-label="Palco do karaokê"]');
      return [palco.querySelector('[role="timer"]').textContent, palco.querySelector('[stroke-dashoffset]').getAttribute('stroke-dashoffset')];
    })()`)));
    const inicioPausa = Date.now();
    await ana.clica('button', 'Pausar fila');
    await Promise.all(todos.map(p => p.acha('timer', 'Tempo restante em pausa')));
    const congelada = await marcacao();
    if (new Set(congelada.map(m => m.join('/'))).size !== 1) throw new Error('a pausa chegou com saldos diferentes');
    if (!(Number(congelada[0][1]) < 0)) throw new Error('o aro deve avançar no sentido horário');
    await ana.clica('button', 'Fechar inscrições');
    await ana.acha('button', 'Abrir inscrições');
    await noPalco(bia);
    await espera(2_200);
    const depois = await marcacao();
    if (JSON.stringify(congelada) !== JSON.stringify(depois)) throw new Error('o aro ou o relógio continuou durante a pausa');
    await ana.clica('button', 'Retomar fila');
    tempoEmPausa = Date.now() - inicioPausa;
    await Promise.all(todos.map(p => p.acha('timer', 'Tempo restante')));
    await ana.clica('button', 'Abrir inscrições');
    await ana.clica('button', 'Fechar Fila do karaokê');
  }, { ate: 7_500 });
  await bia.clica('button', 'Fila do karaokê');
  await bia.clica('switch', 'Voltar ao fim da fila');
  await bia.ate(() => bia.avalia('document.querySelector(\'[aria-label="Voltar ao fim da fila"]\')?.getAttribute("aria-checked") === "true"'), 'opção de voltar ao fim');
  await bia.clica('button', 'Fechar Fila do karaokê');
  await lab.fato('o chat acompanha o fim e respeita quem está lendo mensagens anteriores', async () => {
    for (const p of [caio, ana]) await p.clica('button', 'Chat do karaokê');
    const lista = `document.querySelector('[aria-label="Mensagens do karaokê"]')`;
    const noFim = () => ana.avalia(`(l => l.scrollHeight > l.clientHeight && l.scrollHeight - l.clientHeight - l.scrollTop <= 1)(${lista})`);
    for (let i = 1; i <= 6; i++) {
      if (i > 1) await espera(850);
      await caio.digita(`Recado ${i}. ${'A plateia está animada. '.repeat(9)}`);
      await caio.tecla('Enter');
      await ana.le(`Recado ${i}.`);
    }
    lab.confere(await noFim(), 'o recado mais novo permanece visível');
    await ana.tamanhoDaTela(1360, 600);
    await ana.ate(noFim, 'o fim continua visível na janela menor');
    await ana.avalia(`${lista}.scrollTop = 0`);
    await espera(850);
    await caio.digita('Mais um recado');
    await caio.tecla('Enter');
    await ana.le('Mais um recado');
    lab.confere(await ana.avalia(`${lista}.scrollTop === 0`), 'a leitura no alto não saiu do lugar');
    await ana.tecla('Enter');
    await caio.le('Muito bom');
    await ana.ate(noFim, 'enviar o rascunho leva de volta ao fim');
    await ana.tamanhoDaTela(1360, 770);
    for (const p of [caio, ana]) await p.clica('button', 'Fechar Chat do karaokê');
  }, { ate: 9_000 });
  await noPalco(caio, (TURNO_S + 10) * 1_000);
  const durou = (Date.now() - comecou - tempoEmPausa) / 1_000;
  lab.confere(durou > TURNO_S - 1.5 && durou < TURNO_S + 3, `a vez da Bia passa ao Caio depois de ${durou.toFixed(1)} s ativos e ${(tempoEmPausa / 1_000).toFixed(1)} s em pausa`);
  await lab.fato('a Bia escolheu voltar ao fim e pode deixar a espera', async () => {
    await bia.le('Você é o nº 2 da fila');
    await bia.clica('button', 'Sair da fila');
    await bia.acha('button', 'Entrar na fila');
  }, { ate: 2_000 });
  await caio.clica('button', 'Passar a vez');
  await lab.fato('o Caio deixa o palco, e é a vez da Ana', () => noPalco(ana), { ate: 1_500 });
  await ana.clica('button', 'Modo Música (áudio do computador)');
  await lab.fato('o som do sistema chega estável e responde ao volume', () => confereMusica(ana, bia), { ate: 6_000 });
  await lab.fato('o áudio do computador para ao passar a vez e não volta na próxima apresentação', async () => {
    const capturas = await ana.avalia('__lab.capturas.length');
    await entraNaFila(bia);
    await ana.clica('button', 'Fila do karaokê');
    await ana.clica('switch', 'Voltar ao fim da fila');
    await ana.ate(() => ana.avalia(`document.querySelector('[aria-label="Voltar ao fim da fila"]')?.getAttribute('aria-checked') === 'true'`), 'retorno da Ana');
    await ana.clica('button', 'Passar a vez');
    await noPalco(bia);
    const musica = `document.querySelector('[aria-label="Modo Música (áudio do computador)"]')`;
    lab.confere(await ana.avalia(`${musica}?.getAttribute('aria-disabled') === 'true' && __lab.estadoDoSomCapturado() === 'ended'`),
      'a trilha de áudio foi encerrada e a música está indisponível na espera');
    await bia.clica('button', 'Passar a vez');
    await noPalco(ana);
    lab.confere(await ana.avalia(`${musica}?.getAttribute('aria-pressed') === 'false' && !${musica}.hasAttribute('aria-disabled') && __lab.capturas.length === ${capturas}`),
      'a Ana volta com o botão disponível e sem nova captura automática');
    await ana.clica('button', 'Fechar Fila do karaokê');
  }, { ate: 5_000 });

  lab.passo('— quem modera');
  await entraNaFila(bia);
  await entraNaFila(caio);
  await ana.clica('button', 'Fila do karaokê');
  await ana.clica('button', 'Opções de Caio na fila');
  await ana.clica('menuitem', 'Dar a vez');
  await lab.fato('a Ana passa o Caio na frente', () => noPalco(caio), { ate: 1_500 });
  await ana.clica('button', 'Somar 1 minuto ao turno');
  await lab.fato('e lhe dá mais um minuto', () => ana.le(/1:(2\d|30)/), { ate: 2_000 });
  await ana.clica('button', 'Pular a vez');
  await lab.fato('pula a vez, e é a da Bia', () => noPalco(bia), { ate: 1_500 });

  await ana.clica('button', 'Fechar Fila do karaokê');
  lab.passo('— quando alguém some');
  await entraNaFila(caio);
  lab.rede.cai('serra');
  await lab.fato('a internet da Bia cai no palco, e a vez passa ao Caio', () => Promise.all([ouve(ana, 1, 60_000), caio.acha('button', 'Passar a vez', { ms: 60_000 })]), { ate: 45_000 });
  lab.rede.volta('serra');
  await lab.fato('ela volta e ouve quem canta', () => noPalco(caio, 20_000), { ate: 8_000 });
  await entraNaFila(bia);
  const saiu = await ana.fecha();
  lab.confere(saiu.codigo === 0, `quem conduzia a fila fecha o app (${saiu.ms} ms)`, saiu);
  await lab.fato('o Caio continua no palco', async () => { await espera(1_500); await noPalco(caio); }, { ate: 3_500 });
  await caio.clica('button', 'Passar a vez');
  await lab.fato('e a fila segue: é a vez da Bia', () => noPalco(bia), { ate: 1_500 });
});
