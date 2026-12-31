/**
 * Duas pessoas, sem a comunidade no meio: pedir, aceitar, escrever, trocar arquivos, ligar, mostrar-se, perder a internet no
 * meio da chamada, bloquear e esquecer. Uma terceira, no celular, também liga.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { laboratorio, espera } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';
import { LINHA, confereVolumeDaTela, energia, ligacoes, ouve, saidas, todosSeOuvem, ve } from './lab/chamada.mjs';

const COMUNIDADE = 'Vale do Código';
const resumo = (arquivo) => crypto.createHash('sha256').update(fs.readFileSync(arquivo)).digest('hex');

// Cada Enter deve produzir um registro distinto. A DM conserva o texto no campo
// até a gravação local terminar, inclusive quando a outra pessoa está offline.
async function mandarEmSerie(p, texto) {
  await g.manda(p, texto);
  await p.ate(() => p.avalia(`document.querySelector('textarea[data-compositor]')?.value === ''`),
    'campo liberado depois de enviar ' + texto);
}

await laboratorio('direta', async (lab) => {
  lab.rede.casa('praia');
  lab.rede.casa('serra');
  lab.rede.casa('ilha', 'celular');
  const [ana, bia, caio] = await Promise.all([['Ana', 'praia'], ['Bia', 'serra'], ['Caio', 'ilha']].map(([nome, casa]) => lab.pessoa(nome, { casa })));
  await Promise.all([ana, bia, caio].map((p) => g.criaIdentidade(p)));
  await g.criaComunidade(ana, COMUNIDADE);
  const convite = await g.criaConvite(ana, COMUNIDADE);
  await Promise.all([bia, caio].map((p) => g.entra(p, convite, COMUNIDADE)));

  lab.passo('— pedir');
  await g.pedeConversa(ana, 'Bia');
  await g.manda(ana, 'Oi, Bia');
  await lab.fato('o pedido chega', () => bia.acha('button', 'Conversas diretas, 1 pedido'), { ate: 4_000 });
  await bia.clica('button', /^Conversas diretas/);
  await lab.fato('diz de quem é, e o que espera', () => bia.acha('button', /^Ana @.*Em comum: Vale do Código.*1 mensagem esperando/), { ate: 2_000 });
  await bia.clica('button', 'Aceitar');
  await lab.fato('aceito, a conversa abre com o que ela escreveu', () => g.mensagem(bia, 'Oi, Bia'), { ate: 2_000 });
  await lab.fato('e quem pediu fica sabendo', () => ana.acha('button', 'Ligar'), { ate: 2_000 });
  await g.pedeConversa(caio, 'Ana');
  // Espere que a prévia chegue antes da recusa. Se o pedido some antes do
  // primeiro bloco, o cabeçalho ocupa uma vaga entre os 32 registros seguintes.
  await g.manda(caio, 'Primeiro pedido');
  await ana.acha('button', /^Caio @.*1 mensagem esperando/);
  await ana.clica('button', 'Recusar');
  await ana.clica('button', 'Recusar pedido');
  await lab.fato('um pedido recusado some', () => ana.some('region', /^PEDIDOS/i), { ate: 2_000 });

  lab.passo('— escrever');
  await g.manda(bia, 'Oi, Ana! Tudo bem?');
  await lab.fato('a resposta chega', () => g.mensagem(ana, 'Tudo bem?'), { ate: 1_000 });
  await lab.fato('e a primeira aparece como entregue', () => ana.le('Entregue'), { ate: 2_000 });
  await g.reage(ana, 'Tudo bem?', 'Coração');
  await lab.fato('a reação chega', () => bia.acha('button', /^❤️ 1/), { ate: 1_500 });
  await g.edita(bia, 'Tudo bem?', 'Oi, Ana! Como vai?');
  await lab.fato('a edição chega', () => g.mensagem(ana, 'Como vai?'), { ate: 1_500 });
  await g.responde(ana, 'Como vai?', 'Vou bem');
  await lab.fato('a citação chega', async () => bia.acha(null, /Como vai\?/, { dentro: await g.mensagem(bia, 'Vou bem') }), { ate: 1_500 });
  await g.apaga(ana, 'Oi, Bia');
  await lab.fato('a apagada some dos dois', () => Promise.all([ana, bia].map((p) => p.le('Mensagem apagada'))), { ate: 1_500 });
  const arquivo = path.join(lab.dir, 'orçamento.pdf');
  fs.writeFileSync(arquivo, crypto.randomBytes(3_000_000));
  await g.anexa(ana, arquivo, 'o orçamento');
  await lab.fato('o arquivo chega inteiro', async () => {
    if (resumo(await g.baixa(bia, 'o orçamento', { ms: 20_000 })) !== resumo(arquivo)) throw new Error('não é o mesmo arquivo');
  }, { ate: 8_000 });
  await g.colaImagem(ana);
  await ana.digita('uma captura');
  await ana.tecla('Enter');
  await bia.clica('button', 'Ver imagem', { dentro: await g.mensagem(bia, 'uma captura') });
  await bia.ate(() => bia.avalia('document.querySelector(\'img[alt="imagem-colada.png"]\')?.naturalWidth === 16'), 'a imagem colada na conversa direta');
  await g.vaiParaComunidade(bia, COMUNIDADE);
  await g.manda(ana, 'Me liga depois');
  await lab.fato('com ela noutro lugar, a conversa diz que há o que ler', () => bia.acha('button', /^Conversas diretas, 1 mensagem não lida/), { ate: 2_000 });
  await g.vaiParaConversa(bia, 'Ana');
  await lab.fato('e, lida, para de dizer', () => bia.acha('button', /^Conversas diretas$/), { ate: 2_000 });
  lab.confere(await bia.avalia('document.activeElement.matches("textarea[data-compositor]")'), 'a conversa abre pronta para escrever');

  lab.passo('— ligar');
  await ana.clica('button', 'Ligar');
  await lab.fato('toca do outro lado', () => bia.acha('dialog', 'Ana'), { ate: 2_000 });
  await bia.clica('button', 'Recusar');
  await lab.fato('recusada, para de tocar', () => bia.some('dialog', 'Ana'), { ate: 1_000 });
  await ana.clica('button', 'Desligar');
  await g.liga(bia, ana);
  await lab.fato('atendida, os dois se ouvem', () => todosSeOuvem([ana, bia]), { ate: 4_000 });
  await ana.clica('button', 'Silenciar microfone', { dentro: await ana.acha('group', 'Chamada') });
  await lab.fato('quem se cala não manda mais nada, e a outra vê', () => Promise.all([ouve(bia, 0), bia.le('Microfone de Ana desligado')]), { ate: 2_000 });
  await ana.clica('button', 'Ativar microfone', { dentro: await ana.acha('group', 'Chamada') });
  await lab.fato('e ouve de novo quando ela abre o microfone', () => Promise.all([ouve(bia, 1), bia.naoLe('Microfone de Ana desligado')]), { ate: 2_000 });
  await ana.clica('button', 'Ligar câmera');
  await bia.clica('button', 'Ligar câmera');
  await lab.fato('as duas câmeras chegam', () => Promise.all([ana, bia].map((p) => ve(p, LINHA.camera, 1))), { ate: 6_000 });
  await ana.clica('button', 'Desligar câmera');
  await lab.fato('desligada, a câmera some do outro lado, e a dela segue', () => Promise.all([ve(bia, LINHA.camera, 0), ve(ana, LINHA.camera, 1), bia.some(null, 'Câmera de Ana')]), { ate: 4_000 });
  await bia.clica('button', 'Desligar câmera');
  await ana.clica('button', 'Compartilhar tela');
  const caixa = await ana.acha('dialog', 'Compartilhar tela');
  await ana.clica('switch', 'Transmitir o áudio do sistema', { dentro: caixa });
  await ana.clica('button', 'Compartilhar', { dentro: caixa });
  await lab.fato('a tela chega, com o som dela', async () => {
    await ve(bia, LINHA.tela, 1);
    await bia.ate(async () => (await energia(bia, LINHA.somDaTela)) > 0.0001, 'ouvir o som da tela');
  }, { ate: 6_000 });
  await lab.fato('o volume da tela é independente da voz', () => confereVolumeDaTela(ana, bia), { ate: 6_000 });
  await ana.clica('button', /^Parar/);
  await lab.fato('parada, some', () => ve(bia, LINHA.tela, 0), { ate: 4_000 });
  await lab.fato('e a voz seguiu o tempo todo', () => todosSeOuvem([ana, bia]), { ate: 1_500 });

  lab.passo('— coisas que dão errado');
  lab.rede.cai('serra');
  await lab.fato('sem internet, a chamada não acaba, e diz que está tentando', () => Promise.all([ana, bia].map((p) => p.le('Conectando…', 25_000))), { ate: 4_000 });
  await espera(5_000);
  lab.rede.volta('serra');
  await lab.fato('a internet volta, e os dois se ouvem', () => todosSeOuvem([ana, bia], 25_000), { ate: 6_000 });
  ana.mataNucleo();
  await lab.fato('o núcleo da Ana morre, e a chamada volta sozinha', async () => {
    await espera(500);
    await todosSeOuvem([ana, bia], 25_000);
  }, { ate: 5_000 });
  await bia.clica('button', 'Desligar', { dentro: await bia.acha('region', 'Conversa com Ana') });
  await lab.fato('quando uma desliga, acaba para as duas', () => Promise.all([ana.le('A chamada com Bia terminou.'), ana.some('group', 'Chamada')]), { ate: 2_000 });
  await lab.fato('e não sobra ligação aberta', () => Promise.all([ana, bia].map((p) => p.ate(async () => (await ligacoes(p)).abertas === 0, 'fechar as ligações'))), { ate: 3_000 });

  lab.passo('— quem está em outro lugar');
  await g.vaiParaComunidade(ana, COMUNIDADE);
  await g.criaCanal(ana, 'Sala', 'Voz');
  await g.vaiParaComunidade(bia, COMUNIDADE);
  await g.entraNaVoz(bia, 'Sala');
  await g.vaiParaConversa(ana, 'Bia');
  await ana.clica('button', 'Ligar');
  await lab.fato('quem já está numa chamada não é interrompido, e sabe quem ligou', () => bia.le('Ana ligou, mas você já está numa chamada.'), { ate: 2_000 });
  lab.confere(await bia.quantos('dialog', 'Ana') === 0 && await ana.quantos('group', 'Chamada') === 1, 'e quem ligou continua chamando');
  await ana.clica('button', 'Desligar', { dentro: await ana.acha('region', 'Conversa com Bia') });
  await bia.clica('button', 'Sair da chamada');
  await g.vaiParaConversa(bia, 'Ana');
  await g.liga(bia, ana);
  await lab.fato('saindo da sala, ela liga de volta', () => todosSeOuvem([ana, bia]), { ate: 4_000 });
  await ana.clica('button', 'Desligar', { dentro: await ana.acha('region', 'Conversa com Bia') });
  await bia.some('group', /^Chamada/);
  await bia.fecha();
  await g.manda(ana, 'Você está aí?');
  await ana.clica('button', 'Ligar');
  await espera(1_000);
  await bia.abre();
  await lab.fato('ligar para quem está com o app fechado: toca quando ele abre', () => bia.acha('dialog', 'Ana', { ms: 25_000 }), { ate: 8_000 });
  await bia.clica('button', 'Atender');
  await lab.fato('e a chamada funciona', () => todosSeOuvem([ana, bia]), { ate: 5_000 });
  await ana.clica('button', 'Desligar', { dentro: await ana.acha('region', 'Conversa com Bia') });
  await bia.some('group', /^Chamada/);
  await g.vaiParaConversa(bia, 'Ana');
  await lab.fato('e o que foi escrito com o app fechado está lá', () => g.mensagem(bia, 'Você está aí?'), { ate: 2_000 });

  lab.passo('— no celular');
  await g.manda(caio, 'Sou eu, o Caio');
  await lab.fato('quem foi recusado e escreve de novo volta como pedido', () => ana.acha('button', 'Conversas diretas, 1 pedido'), { ate: 4_000 });
  // Ana já recusou o pedido inicial. A prévia seguinte começa depois dessa marca,
  // então os 32 registros permitidos são todos mensagens novas.
  for (let i = 2; i <= 40; i++) await mandarEmSerie(caio, `recado antes do aceite ${i}`);
  await lab.fato('o pedido mostra só a parte recebida', () => ana.acha('button', /^Caio @.*32 mensagens esperando/), { ate: 5_000 });
  await ana.clica('button', 'Aceitar');
  await lab.fato('o fim do pedido comprido chega depois do aceite', () => g.mensagem(ana, 'recado antes do aceite 40'), { ate: 5_000 });
  await lab.fato('aceito, ele fica sabendo', () => caio.acha('button', 'Ligar'), { ate: 3_000 });
  await g.liga(caio, ana);
  await lab.fato('do celular para casa, os dois se ouvem', () => todosSeOuvem([ana, caio], 25_000), { ate: 8_000 });
  await caio.clica('button', 'Ligar câmera');
  await lab.fato('e se veem', () => ve(ana, LINHA.camera, 1), { ate: 6_000 });
  await caio.clica('button', 'Desligar', { dentro: await caio.acha('region', 'Conversa com Ana') });
  await ana.some('group', /^Chamada/);

  lab.passo('— não querer mais');
  await g.naConversa(ana, 'Caio', 'Bloquear');
  await ana.clica('button', 'Bloquear', { dentro: await ana.acha('dialog', /^Bloquear Caio/) });
  await ana.le('Você bloqueou esta pessoa.');
  await g.manda(caio, 'Alô?');
  await caio.clica('button', 'Ligar');
  await espera(4_000);
  lab.confere(await ana.quantos('dialog', 'Caio') === 0, 'bloqueado, ele não faz tocar');
  await lab.fato('e o que escreve não chega', () => caio.le('Não entregue'), { ate: 2_000 });
  await caio.clica('button', 'Desligar', { dentro: await caio.acha('region', 'Conversa com Ana') });
  await ana.clica('button', 'Desbloquear');
  await lab.fato('desbloqueado, chega', () => g.mensagem(ana, 'Alô?'), { ate: 5_000 });
  await g.naConversa(bia, 'Ana', 'Esquecer conversa');
  await bia.clica('button', 'Esquecer conversa', { dentro: await bia.acha('dialog', /^Esquecer/) });
  await lab.fato('esquecida, some da lista', () => bia.le('Nenhuma conversa ainda'), { ate: 3_000 });
  await espera(1_500);
  lab.confere(await bia.quantos('button', 'Aceitar') === 0, 'e não volta sozinha');
  await g.vaiParaConversa(ana, 'Bia');
  await g.manda(ana, 'Sumiu?');
  await bia.clica('button', 'Aceitar');
  await lab.fato('volta se a outra pessoa escreve, só com o que é novo', async () => {
    await g.mensagem(bia, 'Sumiu?');
    await bia.naoLe('Vou bem');
  }, { ate: 3_000 });

  lab.passo('— uma mensagem entra antes de outras que a Ana já leu');
  const recado = 'A Bia escreveu sem internet';
  lab.rede.cai('serra');
  try {
    await g.manda(bia, recado);
    await g.mensagem(bia, recado);
    // A mensagem da Bia deve ficar acima da parte visível da conversa.
    for (let i = 1; i <= 40; i++) await mandarEmSerie(ana, `nota da Ana ${i}`);
    await g.mensagem(ana, 'nota da Ana 40');
    lab.confere(!(await ana.texto()).includes(recado), 'a Ana ainda não recebeu a mensagem');
  } finally {
    lab.rede.volta('serra');
  }
  await lab.fato('o aviso de mensagem antiga leva à mensagem que ficou fora da tela', async () => {
    const aviso = /^Chegou 1 mensagem mais antiga/;
    await ana.clica('button', aviso, { ms: 25_000 });
    await ana.some('button', aviso);
    await g.mensagem(ana, recado);
    await ana.ate(() => ana.avalia(`[...document.querySelectorAll('article')].some((el) => {
      const r = el.getBoundingClientRect();
      return el.innerText.includes(${JSON.stringify(recado)}) && r.bottom > 0 && r.top < innerHeight;
    })`), 'o recado aparecer na parte visível da conversa');
  }, { ate: 10_000 });
});
