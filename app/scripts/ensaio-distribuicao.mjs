/** Cinco clientes Electron ou dez com LAB_GRUPO=10. Somente a fonte e as redes são simuladas. */
import { laboratorio, espera } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';
import { LINHA, energia, fotos, movimento, todosSeOuvem, ve } from './lab/chamada.mjs';

async function ajudar(p, como) {
  await p.clica('button', 'Configurações de conta');
  await p.clica('tab', 'Rede');
  await p.le('Vídeo nas chamadas em grupo');
  const anterior = await p.avalia(`(() => {
    const el = document.querySelector('select[aria-label="Ajudar a distribuir telas"]');
    const anterior = el.value;
    el.scrollIntoView({block:'center'});
    el.value = ${JSON.stringify(como)};
    el.dispatchEvent(new Event('change', {bubbles: true}));
    return anterior;
  })()`);
  await p.clica('button', 'Fechar configurações');
  return anterior;
}

async function limite(p, mbps) {
  await p.clica('button', 'Configurações de conta');
  await p.clica('tab', 'Rede');
  await p.le('Vídeo nas chamadas em grupo');
  await p.avalia(`(() => {
    const el = document.querySelector('select[aria-label="Limite de upload"]');
    el.scrollIntoView({block:'center'});
    el.value = '${mbps ? 'fixo' : 'auto'}';
    el.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  if (mbps) await p.avalia(`(() => {
    const el = document.querySelector('input[aria-label="Limite de upload em Mbps"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${mbps}');
    el.dispatchEvent(new Event('input', {bubbles: true}));
  })()`);
  await p.clica('button', 'Fechar configurações');
}

async function medidas(p) {
  return p.avalia(`(async () => {
    const result = { video: 0, dados: 0, total: 0, quadros: 0 };
    for (const pc of __lab.pcs) {
      if (pc.connectionState !== "connected") continue;
      (await pc.getStats()).forEach(s => {
        if (s.type === 'transport') result.total += s.bytesSent;
        if (s.type === 'data-channel' && s.label === 'tela/2') result.dados += s.bytesSent;
        if (s.type === 'outbound-rtp' && s.mid === '2') { result.video += s.bytesSent; result.quadros += s.framesEncoded; }
      });
    }
    return result;
  })()`);
}

async function medir(p, ms = 5000) {
  const a = await medidas(p);
  const inicio = performance.now();
  await espera(ms);
  const b = await medidas(p);
  const duracao = performance.now() - inicio;
  return Object.fromEntries(Object.keys(a).map(k => [k, Math.round((k === 'quadros' ? 1000 : 8) * (b[k] - a[k]) / duracao)]));
}

async function qualidade(p) {
  const a = await fotos(p);
  const inicio = performance.now();
  await espera(4900);
  const b = await fotos(p);
  const fps = Math.round((b - a) * 1000 / (performance.now() - inicio));
  const altura = await p.avalia(`document.querySelector('video[aria-label="Tela de Ana"]')?.videoHeight`);
  return { altura, fps };
}

const COMUNIDADE = 'Ateliê do Vale';
await laboratorio('distribuicao', async lab => {
  if (process.env.LAB_PREVIAS) lab.fotos = process.env.LAB_PREVIAS;
  const nomes = ['Ana', 'Bia', 'Caio', 'Duda', 'Rui'];
  const grande = process.env.LAB_GRUPO === '10';
  if (grande) nomes.push('Lia', 'Isa', 'Teo', 'Leo', 'Gui');
  for (const nome of nomes) lab.rede.casa(nome.toLowerCase());
  const todos = await Promise.all(nomes.map(nome => lab.pessoa(nome, { casa: nome.toLowerCase() })));
  // Anotar o tipo de sinal e a presença de acesso à leitura. Nunca guardar chaves.
  await Promise.all(todos.map(p => p.avalia(`(() => {
    const enviar = RTCDataChannel.prototype.send;
    __lab.sinais = [];
    RTCDataChannel.prototype.send = function(dado) {
      if (this.label === 'tela/2' && typeof dado === 'string') {
        const m = JSON.parse(dado);
        const chave = [m.t, m.k, m.vendo, !!m.leitura, m.filhos?.length, !!m.n, m.visivel, !!m.rota];
        __lab.sinais.push(chave);
      }
      return enviar.call(this, dado);
    };
  })()`)));
  const [ana, bia, caio, duda, rui] = todos;
  const publico = grande ? todos.slice(1) : [bia, caio, duda];
  await Promise.all(todos.map(p => g.criaIdentidade(p)));
  await g.criaComunidade(ana, COMUNIDADE);
  const convite = await g.criaConvite(ana, COMUNIDADE);
  await Promise.all(todos.slice(1).map(p => g.entra(p, convite, COMUNIDADE)));
  await g.criaCanal(ana, 'Sala', 'Voz');
  await Promise.all(todos.map(p => g.entraNaVoz(p, 'Sala')));
  await todosSeOuvem(todos);
  // Para medir a referência direta, desativar a ajuda antes de abrir a tela.
  const iniciais = await Promise.all(publico.map(p => ajudar(p, 'nunca')));
  lab.confere(iniciais.every(v => v === 'assistindo'), 'todas as contas começam em Só enquanto assisto');
  if (grande) lab.rede.qualidade('ana', { mbps: 10, atraso: 15 });
  if (process.env.LAB_MOVIMENTO) await ana.avalia('__lab.rolagem = true');
  await ana.clica('button', 'Compartilhar tela');
  const caixa = await ana.acha('dialog', 'Compartilhar tela');
  await ana.clica('switch', 'Transmitir o áudio do sistema', { dentro: caixa });
  await ana.clica('button', 'Compartilhar', { dentro: caixa });
  await Promise.all(publico.map(p => p.clica('button', /^Assistir · Tela de Ana/)));
  await Promise.all(publico.map(p => ve(p, LINHA.tela, 1)));
  if (!grande) {
    await ve(rui, LINHA.tela, 0);
    if (process.env.LAB_PREVIAS) await rui.foto('convite');
  }
  await espera(2000);
  const [direta, inicial] = await Promise.all([medir(ana), qualidade(caio)]);
  lab.passo('Envio direto da Ana (kbps) ' + JSON.stringify(direta));
  const ajudantes = publico.slice(0, grande ? 3 : 1);
  await Promise.all(ajudantes.map(p => ajudar(p, 'assistindo')));
  await ana.le(grande ? '3 colaboradores' : 'Distribuição cooperativa', 20000);
  await Promise.all(ajudantes.map(p => p.le('Retransmitindo para 2', 12000)));
  await Promise.all(publico.map(p => p.le('Distribuição cooperativa')));
  await espera(2500);
  await lab.fato('todos os espectadores recebem imagem em movimento sem cópias RTP', async () => {
    await Promise.all(publico.map(p => movimento(p)));
    await Promise.all(publico.map(p => ve(p, LINHA.tela, 0)));
  });
  await lab.fato('o áudio da tela continua chegando e as vozes estão intactas', async () => {
    await todosSeOuvem(todos);
    return await energia(caio, LINHA.somDaTela) > 0.01;
  });
  const [cooperativa, colaborador, final] = await Promise.all([medir(ana), medir(bia), qualidade(caio)]);
  lab.passo('Reprodução de Caio ' + JSON.stringify({ inicial, final }));
  lab.confere(final.altura >= inicial.altura && final.fps >= inicial.fps * .75,
    'a economia preserva a resolução e pelo menos 75% da taxa de quadros', { inicial, final });
  lab.passo('Envio cooperativo da Ana (kbps) ' + JSON.stringify(cooperativa));
  lab.confere(cooperativa.total < direta.total, 'o upload do apresentador diminui de fato');
  lab.passo('Envio da Bia (kbps) ' + JSON.stringify(colaborador));
  await ana.passaPor('Video', /^Sua tela/);
  await ana.clica('button', /^Detalhes da transmissão/);
  await ana.le('Upload da chamada');
  await ana.le('Via colaborador');
  await ana.le('Colaborando');
  await ana.le(grande ? '6 de 9' : '2 de 3');
  if (process.env.LAB_PREVIAS) { await espera(320); await ana.foto('detalhes'); }
  await ana.tecla('Escape');
  await ana.some('dialog', 'Detalhes da transmissão');
  if (grande) {
    lab.confere(cooperativa.dados > 10 && cooperativa.video === 0 && colaborador.dados > 10,
      'três colaboradores atendem aos nove espectadores');
    lab.rede.qualidade('bia', { atraso: 190, varia: 12, perda: 5, mbps: 3 });
    await lab.fato('o colaborador com perda e atraso deixa de retransmitir e todos continuam assistindo', async () => {
      await ana.le('2 colaboradores', 15000);
      await espera(2500);
      await Promise.all(publico.map(p => movimento(p)));
      const ruim = await medir(bia, 2000);
      lab.passo('Envio após a degradação da conexão da Bia (kbps) ' + JSON.stringify(ruim));
      return ruim.dados < 5;
    });
    lab.rede.qualidade('bia');
    await limite(ana, 1);
    await lab.fato('com 1 Mbps e nove ouvintes, pausa o vídeo mantendo a voz e o áudio da tela', async () => {
      await caio.le('Vídeo pausado para preservar o áudio.');
      await espera(1200);
      const pausada = await medir(ana, 1800);
      lab.passo('Envio com o vídeo pausado (kbps) ' + JSON.stringify(pausada));
      await todosSeOuvem(todos);
      const [sinal, nivel] = await Promise.all([energia(caio, LINHA.somDaTela), caio.avalia('__lab.nivelDaTela()')]);
      lab.passo('Áudio recebido durante a pausa ' + JSON.stringify({ sinal, nivel }));
      return pausada.video === 0 && pausada.dados < 10 && sinal > .01 && nivel > .03;
    });
    await limite(ana, null);
    await lab.fato('ao voltar para automático, todos voltam a ver sem novo clique', async () => {
      await caio.naoLe('Vídeo pausado para preservar o áudio.');
      await Promise.all(publico.map(p => movimento(p)));
    });
    await ana.avalia('__lab.acabaCaptura()');
    await todosSeOuvem(todos);
    return;
  }
  lab.confere(cooperativa.dados > 10 && cooperativa.video === 0 && colaborador.dados > cooperativa.dados * 1.5,
    'um envio na origem e duas cópias na colaboradora');
  await ajudar(bia, 'nunca');
  await lab.fato('ao desligar a ajuda todos voltam à transmissão direta', async () => {
    await Promise.all(publico.map(p => ve(p, LINHA.tela, 1)));
    await Promise.all(publico.map(p => movimento(p)));
  }, { ate: 10000 });
  lab.confere(await rui.avalia("__lab.sinais.every(([tipo, k]) => tipo !== 'oferta' || k === 0)"),
    'quem não abriu a transmissão não ofereceu upload por padrão');
  await ajudar(rui, 'chamada');
  try { await ana.le('Distribuição cooperativa', 15000); }
  catch (e) {
    for (const p of todos) lab.passo(p.nome + ' ' + JSON.stringify(await p.avalia('__lab.sinais.slice(-18)')));
    throw e;
  }
  lab.confere(await ana.avalia("__lab.sinais.some(([tipo,,,leitura, filhos]) => tipo === 'rota' && !leitura && filhos === 2)"),
    'o apresentador não mandou a chave de leitura ao voluntário');
  await rui.acha('button', /^Assistir · Tela de Ana/);
  lab.confere((await fotos(rui)) === 0 && await energia(rui, LINHA.somDaTela) === 0, 'Rui colabora sem abrir a transmissão');
  await espera(2500);
  const semVer = await medir(rui, 2000);
  lab.confere(semVer.dados > 10, 'o voluntário sem a chave de leitura realmente envia vídeo');
  await rui.mata();
  await lab.fato('se o voluntário fecha o app, os três voltam a receber direto', async () => {
    await Promise.all(publico.map(p => ve(p, LINHA.tela, 1)));
    await Promise.all(publico.map(p => movimento(p)));
  }, { ate: 12000 });
  await ana.avalia('__lab.acabaCaptura()');
  await Promise.all(publico.map(p => ve(p, LINHA.tela, 0)));
  await todosSeOuvem([ana, ...publico]);
});
