/**
 * A vida de uma comunidade no app de verdade: gente em três casas, uma no celular, que conversa, troca arquivos, arruma os
 * canais, dá cargos, modera, e segue sem quem a criou.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { laboratorio } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';

const COMUNIDADE = 'Vale do Código';
const resumo = (arquivo) => crypto.createHash('sha256').update(fs.readFileSync(arquivo)).digest('hex');

await laboratorio('comunidade', async (lab) => {
  lab.rede.casa('praia');
  lab.rede.casa('serra');
  lab.rede.casa('ilha', 'celular');
  const [ana, bia, caio, duda] = await Promise.all([['Ana', 'praia'], ['Bia', 'serra'], ['Caio', 'ilha'], ['Duda', 'praia']].map(([nome, casa]) => lab.pessoa(nome, { casa })));
  const chega = (quem, texto) => Promise.all(quem.map((p) => g.mensagem(p, texto)));

  lab.passo('— nascer');
  await Promise.all([ana, bia, caio, duda].map((p) => g.criaIdentidade(p)));
  await lab.fato('quem cria já pode escrever', () => g.criaComunidade(ana, COMUNIDADE), { ate: 4_000 });
  await g.manda(ana, 'Oi, gente');
  const convite = await g.criaConvite(ana, COMUNIDADE);
  await lab.fato('com o convite, os outros entram e leem o que já havia', async () => {
    await Promise.all([bia, caio].map((p) => g.entra(p, convite, COMUNIDADE)));
    await chega([bia, caio], 'Oi, gente');
  }, { ate: 15_000 });

  lab.passo('— conversar');
  await g.vaiPara(caio, 'geral');
  const naCaixa = () => caio.avalia('document.activeElement.matches("textarea[data-compositor]")');
  await caio.ate(naCaixa, 'o canal abrir com o cursor na caixa');
  await caio.avalia('document.activeElement.blur()');
  await caio.tecla('C');
  await caio.digita('heguei');
  await caio.clica('button', 'Enviar mensagem');
  lab.confere(await naCaixa(), 'digitar no fundo e enviar pelo botão mantém o cursor na caixa');
  await lab.fato('do celular para as duas casas', () => chega([ana, bia], 'Cheguei'), { ate: 1_000 });
  await g.responde(bia, 'Cheguei', 'Bem-vindo, Caio');
  await lab.fato('a resposta diz a quem', async () => {
    const linha = await g.mensagem(ana, 'Bem-vindo, Caio');
    await ana.acha('button', /Cheguei/, { dentro: linha });
  }, { ate: 1_000 });
  await g.reage(caio, 'Bem-vindo, Caio', 'Coração');
  await lab.fato('a reação aparece para todos', () => Promise.all([ana, bia, caio].map((p) => p.acha('button', /^❤️ 1/))), { ate: 1_500 });
  await ana.clica('button', /^❤️ 1/);
  await lab.fato('e soma', () => Promise.all([ana, bia, caio].map((p) => p.acha('button', /^❤️ 2/))), { ate: 1_500 });
  await g.edita(bia, 'Bem-vindo, Caio', 'Seja bem-vindo, Caio!');
  await lab.fato('a edição aparece para todos', () => chega([ana, caio], 'Seja bem-vindo, Caio!'), { ate: 1_500 });
  await g.naMensagem(ana, 'Oi, gente', 'Fixar mensagem');
  await caio.clica('button', 'Fixados, arquivos e links');
  await lab.fato('a fixada está na lista de quem está longe', async () => caio.acha('button', /Oi, gente/, { dentro: await caio.acha('tabpanel', 'Fixados') }), { ate: 1_500 });
  await caio.clica('button', 'Fechar geral');
  await ana.clica('textbox', 'Conversar em #geral');
  await ana.digita('Olha isto, @Bi');
  await ana.clica('option', /Bia/, { dentro: await ana.acha('listbox', 'Menções') });
  await ana.tecla('Enter');
  await lab.fato('a menção chega com o nome', () => chega([bia, caio], '@Bia'), { ate: 1_500 });
  await g.apaga(caio, 'Cheguei');
  await lab.fato('a apagada some para todos', () => Promise.all([ana, bia, caio].map((p) => p.le('Mensagem apagada'))), { ate: 1_500 });

  lab.passo('— à parte');
  await g.naMensagem(caio, 'Oi, gente', 'Responder em thread');
  await caio.ate(() => caio.avalia('document.activeElement.getAttribute("aria-label") === "Responder na thread"'), 'o cursor ir para a thread');
  await caio.digita('aqui do lado');
  await caio.tecla('Enter');
  await lab.fato('a thread diz quantas há por ler', () => Promise.all([ana, bia].map((p) => p.acha('button', /^1 resposta 1 não lida/))), { ate: 2_500 });
  await ana.clica('button', /^1 resposta/);
  await ana.escreveEm('Responder na thread', 'estou vendo');
  await ana.tecla('Enter');
  await lab.fato('com ela aberta, a resposta aparece na hora, e não sobra nada por ler', async () => {
    await g.mensagem(caio, 'estou vendo');
    await Promise.all([ana, caio].map((p) => p.acha('button', /^2 respostas$/)));
  }, { ate: 2_500 });
  await Promise.all([ana, caio].map((p) => p.clica('button', 'Fechar Thread')));

  lab.passo('— arquivos');
  const arquivo = path.join(lab.dir, 'fotos da viagem.zip');
  fs.writeFileSync(arquivo, crypto.randomBytes(5_000_000));
  await g.anexa(bia, arquivo, 'as fotos');
  await lab.fato('5 MB chegam inteiros a uma casa e ao celular', async () => {
    const onde = await Promise.all([ana, caio].map((p) => g.baixa(p, 'as fotos', { ms: 30_000 })));
    if (!onde.every((f) => resumo(f) === resumo(arquivo) && path.basename(f) === path.basename(arquivo))) throw new Error('não é o mesmo arquivo');
  }, { ate: 20_000 });

  lab.passo('— procurar');
  await caio.tecla('k', { ctrl: true });
  await caio.digita('seja bem vindo');
  await lab.fato('a busca acha pelo texto e leva até a mensagem', async () => {
    await caio.clica('option', /Seja bem-vindo, Caio!/, { dentro: await caio.acha('dialog', 'Buscar') });
    await caio.some('dialog', 'Buscar');
    await g.mensagem(caio, 'Seja bem-vindo, Caio!');
  }, { ate: 3_000 });

  lab.passo('— canais');
  await g.criaCanal(ana, 'avisos', 'Texto', { soLeitura: true });
  await lab.fato('o canal novo aparece para todos', () => Promise.all([bia, caio].map((p) => p.acha('button', /^avisos/))), { ate: 1_500 });
  await bia.clica('button', /^avisos/);
  await lab.fato('no canal somente leitura, quem não pode escrever sabe por quê', () => bia.le('Seu cargo não pode postar neste canal'), { ate: 1_500 });
  await g.vaiPara(ana, 'avisos');
  await g.manda(ana, 'Reunião às oito');
  await lab.fato('mas lê', () => g.mensagem(bia, 'Reunião às oito'), { ate: 1_500 });
  await g.vaiPara(ana, 'geral');
  await g.noCanal(ana, 'avisos', 'Editar canal');
  await ana.escreveEm('Nome', 'mural');
  await ana.clica('button', 'Salvar alterações');
  await lab.fato('o nome novo aparece para quem está nele', () => bia.acha('heading', 'mural'), { ate: 1_500 });
  await ana.tecla('Escape');
  await g.noCanal(ana, 'mural', 'Excluir canal');
  await ana.clica('button', 'Excluir canal', { dentro: await ana.acha('dialog', /mural/) });
  await lab.fato('excluído, some da lista, e quem estava nele vai para outro', async () => {
    await Promise.all([ana, bia, caio].map((p) => p.some('button', /^mural/)));
    await bia.acha('textbox', 'Conversar em #geral');
  }, { ate: 3_000 });

  lab.passo('— cargos');
  await g.criaCargo(ana, COMUNIDADE, 'Recepção', ['Convidar pessoas', 'Expulsar']);
  await g.daCargo(ana, 'Bia', 'Recepção');
  let deBia;
  await lab.fato('com o cargo, a Bia convida', async () => { deBia = await g.criaConvite(bia, COMUNIDADE); }, { ate: 5_000 });

  lab.passo('— moderar');
  await g.modera(ana, 'Caio', 'Aplicar timeout');
  await lab.fato('em timeout, ele sabe até quando', () => caio.le('Você está em timeout até'), { ate: 1_500 });
  await g.noMembro(ana, 'Caio', /^Remover timeout/);
  await lab.fato('solto, volta a escrever', async () => {
    await g.manda(caio, 'voltei a falar');
    await g.mensagem(ana, 'voltei a falar');
  }, { ate: 3_000 });
  await g.modera(bia, 'Caio', 'Expulsar');
  await lab.fato('expulso, ele fica sabendo e não escreve mais', async () => {
    await caio.le('foi encerrado por expulsão');
    await caio.some('textbox', /^Conversar em/);
  }, { ate: 3_000 });
  await lab.fato('e sai da lista dos outros', async () => ana.some('button', /\bCaio$/, { dentro: await g.membros(ana) }), { ate: 1_500 });
  await lab.fato('o convite com que ele entrou não serve mais para ele', async () => {
    await g.mostraConvite(caio, convite);
    await caio.le('Você já usou este convite para entrar em');
    await g.desiste(caio);
  }, { ate: 12_000 });
  await lab.fato('com um convite novo, ele volta', async () => {
    await g.entra(caio, deBia, COMUNIDADE);
    await g.manda(caio, 'de volta');
    await chega([ana, bia], 'de volta');
  }, { ate: 15_000 });
  await g.modera(ana, 'Caio', 'Banir');
  await lab.fato('banido, ele fica sabendo', () => caio.le('foi encerrado por banimento'), { ate: 3_000 });
  await lab.fato('e nem com convite novo entra', async () => {
    const outro = await g.criaConvite(ana, COMUNIDADE);
    await g.mostraConvite(caio, outro);
    await caio.le('Você não pode entrar em');
    await g.desiste(caio);
  }, { ate: 12_000 });
  await g.naComunidade(ana, COMUNIDADE, 'Configurações da comunidade');
  await ana.clica('tab', 'Moderação');
  await ana.clica('tab', /^Banidos/);
  await ana.clica('button', 'Revogar banimento de Caio');
  await ana.some('button', 'Revogar banimento de Caio');
  await ana.clica('button', 'Fechar configurações');
  await lab.fato('perdoado, ele entra de novo', async () => {
    await g.entra(caio, await g.criaConvite(ana, COMUNIDADE), COMUNIDADE);
    await g.manda(caio, 'obrigado');
    await chega([ana, bia], 'obrigado');
  }, { ate: 15_000 });

  lab.passo('— sem quem criou');
  await ana.fecha();
  await lab.fato('os outros seguem conversando', async () => {
    await g.manda(bia, 'A Ana saiu?');
    await g.mensagem(caio, 'A Ana saiu?');
    await g.manda(caio, 'Parece que sim');
    await g.mensagem(bia, 'Parece que sim');
  }, { ate: 3_000 });
  await lab.fato('gente nova entra, e lê tudo', async () => {
    await g.entra(duda, deBia, COMUNIDADE);
    await chega([duda], 'Parece que sim');
    await chega([duda], 'Seja bem-vindo, Caio!');
  }, { ate: 15_000 });
  await g.manda(duda, 'Oi! Cheguei agora');
  await lab.fato('e já conversa', () => chega([bia, caio], 'Oi! Cheguei agora'), { ate: 1_500 });
  await lab.fato('até o arquivo de quem está longe ela baixa', async () => {
    if (resumo(await g.baixa(duda, 'as fotos', { ms: 30_000 })) !== resumo(arquivo)) throw new Error('não é o mesmo arquivo');
  }, { ate: 15_000 });
  await ana.reabre();
  await lab.fato('ela volta e lê o que perdeu', () => chega([ana], 'Oi! Cheguei agora'), { ate: 8_000 });
  await lab.fato('com a Duda entre os membros', async () => ana.acha('button', /\bDuda$/, { dentro: await g.membros(ana) }), { ate: 2_000 });

  lab.passo('— ir embora');
  await g.naComunidade(caio, COMUNIDADE, 'Sair da comunidade');
  await caio.clica('button', 'Sair da comunidade', { dentro: await caio.acha('dialog', /^Sair de/) });
  await lab.fato('quem sai fica sem a comunidade', async () => caio.some('button', new RegExp(`^${COMUNIDADE}`), { dentro: await g.colunaDosIcones(caio) }), { ate: 5_000 });
  await lab.fato('e some da lista dos outros', async () => ana.some('button', /\bCaio$/, { dentro: await g.membros(ana) }), { ate: 3_000 });
  await g.naComunidade(ana, COMUNIDADE, 'Configurações da comunidade');
  await ana.clica('button', 'Encerrar comunidade');
  const caixa = await ana.acha('dialog', `Encerrar ${COMUNIDADE}?`);
  await ana.clica('textbox', /^Digite/, { dentro: caixa });
  await ana.digita(COMUNIDADE);
  await ana.clica('button', 'Encerrar comunidade', { dentro: caixa });
  await lab.fato('encerrada, ninguém mais escreve, e o que havia continua legível', () => Promise.all([ana, bia, duda].map(async (p) => {
    await p.le('Esta comunidade foi encerrada em');
    await p.some('textbox', /^Conversar em/);
    await g.mensagem(p, 'Oi! Cheguei agora');
  })), { ate: 5_000 });
  await duda.clica('button', 'Excluir cópia');
  await duda.clica('button', 'Excluir cópia', { dentro: await duda.acha('dialog', /^Excluir a cópia/) });
  await lab.fato('e quem quiser apaga a cópia', async () => duda.some('button', new RegExp(`^${COMUNIDADE}`), { dentro: await g.colunaDosIcones(duda) }), { ate: 3_000 });
});
