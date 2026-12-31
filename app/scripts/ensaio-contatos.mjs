/** Três instalações independentes, incluindo a pessoa que dispensa o toque. */
import { laboratorio, espera } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';
import { ouve, todosSeOuvem } from './lab/chamada.mjs';

const sala = 'Clube do livro';
const comunidade = 'Leitores';
const abrir = async (p, acao) => {
  await p.clica('button', 'Salas e categorias');
  await p.clica('menuitem', acao);
};

async function confereColunas(lab, pessoa) {
  const [w, h] = await pessoa.avalia('[innerWidth, innerHeight]');
  for (const largura of [1920, 640]) {
    await pessoa.tamanhoDaTela(largura, 900);
    const { linha, nomes, larguraLista, controles } = await pessoa.avalia(`(() => {
      const lista = document.querySelector('nav[aria-label="Conversas"]');
      const esquerda = lista.parentElement.querySelector('header');
      const direita = document.querySelector('[aria-label="Participantes da sala"]').closest('header');
      const a = esquerda.getBoundingClientRect(), b = direita.getBoundingClientRect();
      const borda = el => getComputedStyle(el).borderBottom;
      const colunas = [...lista.querySelectorAll('[data-linha-da-lista] [data-nome]')].map(n => n.getBoundingClientRect().x);
      return {
        linha: a.height === 56 && a.bottom === b.bottom && a.right === b.left &&
          parseFloat(borda(esquerda)) > 0 && borda(esquerda) === borda(direita),
        larguraLista: a.width,
        nomes: colunas.length === 3 && new Set(colunas).size === 1,
        controles: direita.scrollWidth <= direita.clientWidth && direita.querySelector('h1').clientWidth > 0,
      };
    })()`);
    lab.confere(linha && larguraLista === 240 && controles, 'cabeçalhos contínuos e controles visíveis em ' + largura + ' px');
    lab.confere(nomes, 'notas, sala e contato na mesma coluna em ' + largura + ' px');
  }
  await pessoa.clica('button', 'Mais opções da sala');
  await pessoa.acha('menuitem', 'Fixados, arquivos e links');
  await pessoa.acha('menuitem', 'Silenciar notificações da sala');
  await pessoa.acha('menuitem', 'Buscar');
  await pessoa.tecla('Escape');
  await pessoa.tamanhoDaTela(w, h);
}

await laboratorio('contatos', async (lab) => {
  const pessoas = await Promise.all(['Ana', 'Bia', 'Caio'].map(nome => {
    lab.rede.casa(nome);
    return lab.pessoa(nome, { casa: nome });
  }));
  const [ana, bia, caio] = pessoas;
  await Promise.all(pessoas.map(p => g.criaIdentidade(p)));
  await g.criaComunidade(ana, comunidade);
  const convite = await g.criaConvite(ana, comunidade);
  await Promise.all([bia, caio].map(p => g.entra(p, convite, comunidade)));
  await g.pedeConversa(ana, 'Bia');
  await g.manda(ana, 'Bem-vinda');
  await bia.clica('button', /^Conversas diretas/);
  await bia.clica('button', 'Aceitar');
  await ana.acha('button', 'Ligar');
  lab.passo('— criar sala e entrar por convite');
  await abrir(ana, 'Criar sala privada');
  await ana.escreveEm('Nome da sala', sala);
  await ana.clica('button', 'Criar sala');
  const { valor } = await ana.acha('textbox', 'Link de convite');
  await ana.clica('button', 'Abrir sala');
  await ana.acha('textbox', 'Conversar em ' + sala);
  await confereColunas(lab, ana);
  await Promise.all([bia, caio].map(async p => {
    if (p === bia) {
      await abrir(p, 'Entrar com convite');
      await p.escreveEm('Link ou código do convite', valor);
      await p.clica('button', 'Continuar');
      await p.le('Sala privada · ');
      await p.clica('button', 'Entrar em ' + sala);
    } else await g.entra(p, valor, sala);
    await p.acha('textbox', 'Conversar em ' + sala);
  }));
  await g.manda(ana, 'Próximo encontro');
  await lab.fato('a mensagem chega às duas pessoas', () => Promise.all([bia, caio].map(p => g.mensagem(p, 'Próximo encontro'))), { ate: 6_000 });
  await g.colaImagem(ana);
  await ana.tecla('Enter');
  await Promise.all([bia, caio].map(p => p.acha('button', 'Ver imagem')));
  await bia.clica('button', 'Ver imagem');
  await bia.ate(() => bia.avalia('document.querySelector(\'img[alt="imagem-colada.png"]\')?.naturalWidth === 16'), 'imagem recebida na sala sem legenda');
  await g.reage(bia, 'Próximo encontro', 'Coração');
  await ana.acha('button', /^❤️ 1/);
  await ana.clica('button', 'Participantes da sala');
  await ana.acha('button', 'Silenciar mensagens de Bia');
  await ana.clica('button', 'Convidar');
  lab.confere((await ana.acha('textbox', 'Link de convite')).valor === valor, 'o convite válido continua disponível');
  await ana.clica('button', 'Voltar');
  await espera(250);
  await lab.retrata('participantes');
  await ana.clica('button', 'Silenciar mensagens de Bia');
  await bia.le('A liderança da sala silenciou suas mensagens.');
  await ana.clica('button', 'Permitir mensagens de Bia');
  await ana.clica('button', 'Silenciar microfone de Bia');
  await ana.acha('button', 'Permitir microfone de Bia');
  await g.manda(bia, 'Ainda posso escrever');
  await ana.clica('button', 'Permitir microfone de Bia');
  await ana.acha('button', 'Silenciar microfone de Bia');
  await ana.tecla('Escape');
  await ana.some('dialog', 'Participantes da sala');
  await g.mensagem(ana, 'Ainda posso escrever');
  await g.vaiParaComunidade(caio, comunidade);
  await ana.clica('button', 'Ligar para a sala');
  await lab.fato('o aviso chega até fora da sala', () => Promise.all([bia, caio].map(p => p.acha('dialog', 'Chamada em ' + sala))), { ate: 8_000 });
  await lab.retrata('toque');
  await caio.clica('button', 'Parar de tocar');
  await bia.clica('button', 'Entrar na chamada', { dentro: await bia.acha('dialog', 'Chamada em ' + sala) });
  await lab.fato('Ana e Bia se ouvem', () => todosSeOuvem([ana, bia]), { ate: 8_000 });
  lab.confere(await caio.quantos('button', 'Parar de tocar') === 0, 'a entrada de Bia não faz tocar de novo para Caio');
  await ana.clica('button', 'Recolher chamada');
  await ana.clica('button', 'Participantes da sala');
  await ana.clica('button', 'Silenciar microfone de Bia');
  await lab.fato('a restrição só fecha o microfone de Bia', () => Promise.all([ouve(ana, 0), ouve(bia, 1)]), { ate: 6_000 });
  await ana.clica('button', 'Permitir microfone de Bia');
  await ana.acha('button', 'Silenciar microfone de Bia');
  await ana.tecla('Escape');
  await ana.some('dialog', 'Participantes da sala');
  await espera(1_200);
  await ouve(ana, 0);
  await bia.clica('button', 'Ativar microfone');
  await lab.fato('só Bia reabre o próprio microfone', () => todosSeOuvem([ana, bia]), { ate: 5_000 });
  await Promise.all([ana, bia].map(p => p.clica('button', 'Sair da chamada')));
  await ana.clica('button', 'Participantes da sala');
  await ana.clica('button', 'Transferir liderança para Bia');
  await ana.clica('button', 'Transferir liderança');
  await ana.acha('button', 'Sair da sala');
  await ana.tecla('Escape');
  await bia.clica('button', 'Participantes da sala');
  await bia.clica('button', 'Expulsar Caio');
  await bia.clica('button', 'Expulsar');
  await bia.acha('button', 'Transferir liderança para Ana');
  await bia.some('button', 'Expulsar Caio');
  await bia.tecla('Escape');
  await bia.some('dialog', 'Participantes da sala');

  lab.passo('— organizar conversas');
  await abrir(ana, 'Nova categoria');
  await ana.escreveEm('Nome da categoria', 'Amigos');
  await ana.clica('button', 'Criar categoria');
  await ana.arrasta('button', /^Bia .*@/, /^Amigos/i);
  await ana.acha('button', /^Bia/, { dentro: await ana.acha('region', 'Amigos') });
  await ana.arrasta('button', 'Sala privada ' + sala, /^Amigos/i);
  await ana.acha('button', 'Sala privada ' + sala, { dentro: await ana.acha('region', 'Amigos') });
  await ana.clica('button', 'Sala privada ' + sala, { botao: 'right' });
  await ana.clica('menuitem', 'Fixar sala');
  await ana.clica('button', /^Bia .*@/, { botao: 'right' });
  await ana.clica('menuitem', 'Favoritar contato');
  await ana.clica('button', /^Bia/, { botao: 'right', dentro: await ana.acha('region', 'Amigos') });
  await ana.clica('menuitem', 'Destaque');
  await ana.clica('button', 'Cor #50c79f');
  await lab.retrata('destaque');
  await ana.clica('button', 'Salvar');
  await lab.retrata('agenda');
  await ana.clica('button', 'Favoritos');
  await ana.acha('button', /^Bia/, { dentro: await ana.acha('navigation', 'Conversas') });
  lab.confere(await ana.quantos('button', 'Sala privada ' + sala) === 0, 'favoritos filtra as conversas');
  await ana.clica('button', /^Bia/, { botao: 'right', dentro: await ana.acha('navigation', 'Conversas') });
  await ana.clica('menuitem', 'Remover dos favoritos');
  await ana.some('button', /^Bia/);
  await g.vaiParaConversa(ana, 'Bia');
  await g.naConversa(ana, 'Bia', 'Bloquear');
  await ana.clica('button', 'Bloquear', { dentro: await ana.acha('dialog', /^Bloquear Bia/) });
  await g.naConversa(ana, 'Bia', 'Esquecer conversa');
  await ana.clica('button', 'Esquecer conversa', { dentro: await ana.acha('dialog', /^Esquecer/) });
  await ana.clica('button', /^Conversas diretas/);
  await ana.clica('button', 'Contatos bloqueados');
  await ana.acha('button', /^Bia/);
  await ana.acha('button', 'Desbloquear Bia');
  await espera(200);
  await lab.retrata('bloqueados');
  await ana.clica('button', /^Bia/, { dentro: await ana.acha('navigation', 'Conversas') });
  await ana.clica('button', 'Desbloquear');
  await g.manda(ana, 'De volta');
  await g.vaiParaConversa(bia, 'Ana');
  await g.mensagem(bia, 'De volta');
  await g.manda(bia, 'Tudo bem');
  await g.mensagem(ana, 'Tudo bem');
  await espera(300);
  lab.confere(await ana.quantos('button', 'Aceitar') === 0, 'um desbloqueio restabelece a conversa nos dois sentidos');
});
