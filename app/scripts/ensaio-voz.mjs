/**
 * Uma noite de conversa no app de verdade: quatro pessoas em três casas, duas na mesma, uma no celular. Cada uma fala, se
 * cala, mostra a câmera e a tela, muda de sala, fecha o app, perde a internet e a luz, e as outras têm de continuar se ouvindo.
 */
import { laboratorio, espera } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';
import { LINHA, confereMusica, confereVolumeDaTela, energia, ligacoes, ouve, saidas, todosSeOuvem, ve } from './lab/chamada.mjs';

const COMUNIDADE = 'Vale do Código';

await laboratorio('voz', async (lab) => {
  lab.rede.casa('praia');
  lab.rede.casa('serra');
  lab.rede.casa('ilha', 'celular');
  const todos = await Promise.all([['Ana', 'praia'], ['Bia', 'serra'], ['Caio', 'ilha'], ['Duda', 'praia']].map(([nome, casa]) => lab.pessoa(nome, { casa })));
  const [ana, bia, caio, duda] = todos;
  await Promise.all(todos.map((p) => g.criaIdentidade(p)));
  await g.criaComunidade(ana, COMUNIDADE);
  const convite = await g.criaConvite(ana, COMUNIDADE);
  await Promise.all([bia, caio, duda].map((p) => g.entra(p, convite, COMUNIDADE)));
  await g.criaCanal(ana, 'Sala', 'Voz');
  await g.criaCanal(ana, 'Varanda', 'Voz');

  lab.passo('— entrar');
  await Promise.all(todos.map((p) => g.entraNaVoz(p, 'Sala')));
  await lab.fato('os quatro se ouvem', () => todosSeOuvem(todos), { ate: 8_000 });

  lab.passo('— calar-se');
  await ana.clica('button', 'Silenciar microfone');
  await lab.fato('quem se cala não manda mais nada', () => Promise.all([bia, caio, duda].map((p) => ouve(p, 2))), { ate: 2_000 });
  await lab.fato('e os outros veem', () => caio.acha('button', /^Ana, microfone desligado/), { ate: 1_000 });
  await ana.clica('button', 'Ativar microfone');
  await lab.fato('de volta, todos se ouvem', () => todosSeOuvem(todos), { ate: 2_000 });
  await bia.clica('button', 'Ensurdecer');
  await lab.fato('ensurdecida, nada toca no computador dela, e ela não fala', async () => {
    await bia.ate(async () => (await saidas(bia)).every((s) => s.mudo), 'tudo mudo');
    await ouve(ana, 2);
  }, { ate: 2_500 });
  await bia.clica('button', 'Reativar áudio');
  await lab.fato('de volta, ela ouve e é ouvida', async () => {
    await todosSeOuvem(todos);
    await bia.ate(async () => (await saidas(bia)).every((s) => !s.mudo && s.tocando), 'tudo tocar');
  }, { ate: 2_500 });

  lab.passo('— câmeras');
  await ana.clica('button', 'Ligar câmera');
  await lab.fato('a câmera da Ana chega aos três', () => Promise.all([bia, caio, duda].map((p) => ve(p, LINHA.camera, 1))), { ate: 6_000 });
  await bia.clica('button', 'Ligar câmera');
  await lab.fato('duas câmeras ao mesmo tempo', () => Promise.all([ve(caio, LINHA.camera, 2), ve(ana, LINHA.camera, 1)]), { ate: 6_000 });
  await ana.clica('button', 'Desligar câmera');
  await bia.clica('button', 'Desligar câmera');
  await lab.fato('desligadas, nada mais chega', () => Promise.all(todos.map((p) => ve(p, LINHA.camera, 0))), { ate: 4_000 });
  await lab.fato('e a voz seguiu', () => todosSeOuvem(todos), { ate: 1_500 });

  lab.passo('— a tela');
  await ana.clica('button', 'Compartilhar tela');
  const caixa = await ana.acha('dialog', 'Compartilhar tela');
  await ana.clica('switch', 'Transmitir o áudio do sistema', { dentro: caixa });
  await ana.clica('button', 'Compartilhar', { dentro: caixa });
  await lab.fato('a tela da Ana chega aos três, com o som dela', () => Promise.all([bia, caio, duda].map(async (p) => {
    await ve(p, LINHA.tela, 1);
    await p.ate(async () => (await energia(p, LINHA.somDaTela)) > 0.01, 'o som da tela');
  })), { ate: 9_000 });
  await lab.fato('Ana ajusta o envio e Bia reforça e silencia só a tela', () => confereVolumeDaTela(ana, bia), { ate: 6_000 });
  await bia.clica('button', 'Ocultar vídeo');
  await lab.fato('escondida, ela não gasta internet', () => ve(bia, LINHA.tela, 0), { ate: 4_000 });
  await bia.clica('button', 'Mostrar vídeo');
  await lab.fato('e volta', () => ve(bia, LINHA.tela, 1), { ate: 4_000 });
  await ana.avalia('__lab.acabaCaptura()');
  await lab.fato('parada pelo sistema, some de todos', async () => {
    await Promise.all([bia, caio, duda].map((p) => ve(p, LINHA.tela, 0)));
    await Promise.all(todos.map((p) => p.some('Video', /^Tela de/)));
  }, { ate: 5_000 });

  lab.passo('— música');
  await ana.clica('button', 'Modo Música (áudio do computador)');
  await lab.fato('a música da Ana chega estável e responde ao volume', () => confereMusica(ana, duda), { ate: 6_000 });
  await ana.clica('button', 'Desligar Modo Música');

  lab.passo('— mudar de sala com a câmera ligada');
  await bia.clica('button', 'Ligar câmera');
  await lab.fato('todos na sala veem a Bia', () => Promise.all([ana, caio, duda].map((p) => ve(p, LINHA.camera, 1))), { ate: 6_000 });
  await g.entraNaVoz(bia, 'Varanda');
  await lab.fato('na outra sala ela não ouve nem é ouvida', () => Promise.all([ouve(bia, 0), ouve(ana, 2), ouve(caio, 2)]), { ate: 3_000 });
  await lab.fato('a troca desliga a câmera e a imagem some da sala anterior', () => Promise.all([
    bia.acha('button', 'Ligar câmera'), ...[ana, caio, duda].map((p) => ve(p, LINHA.camera, 0)),
  ]), { ate: 4_000 });
  await lab.fato('e não sobra ligação aberta', () => bia.ate(async () => (await ligacoes(bia)).abertas === 0, 'fechar as ligações'), { ate: 3_000 });
  await g.entraNaVoz(bia, 'Sala');
  await lab.fato('de volta, todos se ouvem', () => todosSeOuvem(todos), { ate: 5_000 });

  lab.passo('— quem criou vai embora');
  const saiu = await ana.fecha();
  lab.confere(saiu.codigo === 0 && saiu.ms < 3_000, `o app da Ana fecha direito (${saiu.ms} ms)`, saiu);
  await lab.fato('os outros três continuam se ouvindo', () => todosSeOuvem([bia, caio, duda]), { ate: 2_000 });
  await g.vaiPara(caio, 'geral');
  await g.vaiPara(bia, 'geral');
  await g.manda(bia, 'seguimos sem ela');
  await lab.fato('e conversando por escrito', () => g.mensagem(caio, 'seguimos sem ela'), { ate: 2_000 });
  await ana.abre();
  await ana.clica('button', new RegExp(`^${COMUNIDADE}`));
  await lab.fato('ela volta e lê o que perdeu', () => g.mensagem(ana, 'seguimos sem ela'), { ate: 8_000 });
  await g.entraNaVoz(ana, 'Sala');
  await lab.fato('e todos se ouvem de novo', () => todosSeOuvem(todos), { ate: 6_000 });

  lab.passo('— coisas que dão errado');
  bia.mataNucleo();
  await lab.fato('o núcleo da Bia morre, e a chamada dela volta sozinha', async () => {
    await espera(500);
    await todosSeOuvem(todos, 25_000);
  }, { ate: 12_000 });
  lab.rede.cai('serra');
  await espera(12_000);
  lab.rede.volta('serra');
  await lab.fato('a internet da Bia cai por 12 s, e a chamada volta', () => todosSeOuvem(todos, 25_000), { ate: 6_000 });
  lab.rede.cai('ilha');
  await espera(18_000);
  lab.rede.volta('ilha');
  await lab.fato('a do Caio, no celular, por 18 s', () => todosSeOuvem(todos, 25_000), { ate: 10_000 });
  await duda.mata();
  await lab.fato('falta luz para a Duda, e os outros seguem', () => todosSeOuvem([ana, bia, caio]), { ate: 9_000 });
  await lab.fato('ela some da sala', () => ana.some('button', /^Duda/, { ms: 60_000 }), { ate: 50_000 });
  await duda.abre();
  await duda.clica('button', new RegExp(`^${COMUNIDADE}`));
  await g.entraNaVoz(duda, 'Sala');
  await lab.fato('ela volta e todos se ouvem', () => todosSeOuvem(todos), { ate: 6_000 });
  await caio.recarrega();
  await caio.clica('button', new RegExp(`^${COMUNIDADE}`));
  await g.entraNaVoz(caio, 'Sala');
  await lab.fato('a tela do Caio recarrega, ele entra de novo e todos se ouvem', () => todosSeOuvem(todos, 25_000), { ate: 12_000 });
});
