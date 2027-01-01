/**
 * O que as pessoas fazem no Uniduni, passo a passo na tela. Um gesto por função, para o roteiro dizer o
 * que acontece, e não onde se clica.
 */

export async function criaIdentidade(p, nome = p.nome) {
  await p.escreveEm('Nome de exibição', nome);
  await p.clica('button', 'Criar identidade');
  await p.acha('button', 'Criar ou entrar numa comunidade');
}

export async function criaComunidade(p, nome) {
  await p.clica('button', 'Criar comunidade');
  await p.escreveEm('Nome', nome);
  await p.clica('button', 'Criar comunidade');
  await p.acha('textbox', 'Conversar em #geral');
}

/** A coluna dos ícones: quem está nela, está na conta. */
export function colunaDosIcones(p) {
  return p.acha('navigation', 'Comunidades e conversas');
}

export async function vaiParaComunidade(p, comunidade) {
  await p.clica('button', new RegExp(`^${comunidade}`), { dentro: await colunaDosIcones(p) });
}

/** Pelo menu do ícone da comunidade. */
export async function naComunidade(p, comunidade, acao) {
  await p.clica('button', new RegExp(`^${comunidade}`), { botao: 'right', dentro: await colunaDosIcones(p) });
  await p.clica('menuitem', acao);
}

/** Devolve o link. */
export async function criaConvite(p, comunidade) {
  await naComunidade(p, comunidade, 'Convidar pessoas');
  await p.clica('button', 'Criar convite', { dentro: await p.acha('dialog', 'Criar convite') });
  const { valor } = await p.acha('textbox', 'Link do convite');
  await p.clica('button', 'Concluir');
  await p.tecla('Escape');
  await p.acha('textbox', /^Conversar em/);
  return valor;
}

/** Do botão até o código conferido. */
export async function mostraConvite(p, link) {
  if ((await p.quantos('button', 'Entrar com convite')) > 0) await p.clica('button', 'Entrar com convite');
  else {
    await p.clica('button', 'Criar ou entrar numa comunidade');
    await p.clica('menuitem', 'Entrar com convite');
  }
  await p.escreveEm('Link ou código do convite', link);
  await p.clica('button', 'Continuar');
}

/** Fecha a caixa que estiver aberta. */
export async function desiste(p) {
  await p.tecla('Escape');
  await p.some('dialog', /./);
}

/** Do código até o canal aberto. */
export async function entra(p, link, comunidade, { ms = 40_000 } = {}) {
  await mostraConvite(p, link);
  await p.clica('button', `Entrar em ${comunidade}`, { ms });
  await p.acha('textbox', /^Conversar em/, { ms });
}

/** No canal ou na conversa direta que está aberta. */
export async function manda(p, texto) {
  await p.clica('textbox', /^(Conversar em|Mensagem para) /);
  await p.digita(texto);
  await p.tecla('Enter');
}

/** Usa a área de transferência do Chromium headless do ensaio. Ainda não envia. */
export async function colaImagem(p, { semFoco = false } = {}) {
  await p.clica('textbox', /^(Conversar em|Mensagem para) /);
  await p.avalia(`(async () => {
    const tela = document.createElement('canvas');
    tela.width = tela.height = 16;
    const ctx = tela.getContext('2d');
    ctx.fillStyle = '#168c92';
    ctx.fillRect(0, 0, 16, 16);
    const png = await new Promise(resolve => tela.toBlob(resolve));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  })()`);
  if (semFoco) await p.avalia('document.activeElement.blur()');
  await p.tecla('v', { ctrl: true });
  await p.le('Imagem colada');
  await p.ate(() => p.avalia('!!document.querySelector(\'[role="status"] img\')?.naturalWidth'), 'a miniatura da colagem');
}

/** A linha da mensagem que tem este texto. Quem só a cita, em resposta, não conta: a citação é um botão. */
export async function mensagem(p, texto, { ms } = {}) {
  let linha;
  await p.ate(async () => {
    const nos = await p.arvore();
    const porId = new Map(nos.map((n) => [n.no, n]));
    for (const n of nos) {
      if (n.papel !== 'StaticText' || !n.nome.includes(texto)) continue;
      for (let x = porId.get(n.pai); x !== undefined && x.papel !== 'button'; x = porId.get(x.pai)) {
        if (x.papel === 'article') {
          linha = x;
          return true;
        }
      }
    }
    return false;
  }, `a mensagem "${texto}"`, ms);
  return linha;
}

/** Pelo menu que o botão direito abre em cima dela. */
export async function naMensagem(p, texto, acao) {
  await p.clicaEm(await mensagem(p, texto), { botao: 'right' });
  await p.clica('menuitem', acao);
}

export async function responde(p, texto, resposta) {
  await naMensagem(p, texto, 'Responder');
  await p.acha('button', 'Cancelar resposta');
  await manda(p, resposta);
}

export async function reage(p, texto, emoji) {
  await naMensagem(p, texto, 'Adicionar reação');
  await p.clica('button', emoji, { dentro: await p.acha('dialog', 'Escolher emoji') });
}

export async function edita(p, texto, novo) {
  await naMensagem(p, texto, 'Editar mensagem');
  await p.escreveEm('Editar mensagem', novo);
  await p.tecla('Enter');
}

export async function apaga(p, texto) {
  await naMensagem(p, texto, 'Apagar mensagem');
  await p.clica('button', 'Apagar mensagem', { dentro: await p.acha('dialog', 'Apagar mensagem?') });
}

/** Escolhe o arquivo na caixa do sistema e manda com a mensagem. */
export async function anexa(p, arquivo, texto) {
  p.responde({ abrir: arquivo });
  await p.clica('button', 'Anexar arquivo');
  await p.acha('button', 'Remover anexo');
  await manda(p, texto);
}

/** Devolve onde o arquivo ficou. */
export async function baixa(p, texto, { ms } = {}) {
  const linha = await mensagem(p, texto);
  await p.clica('button', 'Baixar', { dentro: linha, ms });
  return mostraNaPasta(p, texto, { ms });
}

/** Um arquivo já recebido deve estar disponível sem a rede. */
export async function mostraNaPasta(p, texto, { ms } = {}) {
  const linha = await mensagem(p, texto);
  const antes = p.caixasVistas().length;
  await p.clica('button', 'Mostrar na pasta', { dentro: linha, ms });
  const mostrou = () => p.caixasVistas().slice(antes).find((c) => c.tipo === 'mostrou');
  await p.ate(() => mostrou() !== undefined, 'a pasta abrir', ms);
  return mostrou().p;
}

/** Fecha a lateral que estiver aberta: membros, fixados, thread. */
export async function fechaLateral(p) {
  if ((await p.quantos('button', /^Fechar (Membros|Thread|geral)$/)) > 0) await p.clica('button', /^Fechar (Membros|Thread|geral)$/);
}

/** O painel de membros, aberto se não estava. */
export async function membros(p) {
  if ((await p.quantos('complementary', 'Membros')) === 0) await p.clica('button', 'Membros');
  return p.acha('complementary', 'Membros');
}

/** Pelo menu do botão direito em cima da pessoa, no painel de membros. */
export async function noMembro(p, nome, acao) {
  await p.clica('button', new RegExp(`\\b${nome}(?: Em uma chamada)?$`), { botao: 'right', dentro: await membros(p) });
  await p.clica('menuitem', acao);
}

/** Expulsar, banir ou aplicar timeout, com a confirmação. */
export async function modera(p, nome, acao) {
  await noMembro(p, nome, acao);
  await p.clica('button', new RegExp(`^${acao}`), { dentro: await p.acha('dialog', new RegExp(`^${acao}.* ${nome}\\?$`)) });
}

export async function criaCargo(p, comunidade, nome, permissoes) {
  await naComunidade(p, comunidade, 'Configurações da comunidade');
  await p.clica('tab', 'Cargos');
  await p.clica('button', 'Novo cargo');
  await p.escreveEm('Nome', nome);
  for (const x of permissoes) await p.clica('checkbox', x);
  await p.clica('button', 'Criar cargo');
  await p.some('button', 'Criar cargo');
  await p.clica('button', 'Fechar configurações');
}

/** Pelo perfil da pessoa. O mesmo gesto dá e tira. */
export async function daCargo(p, nome, cargo) {
  await p.clica('button', new RegExp(`\\b${nome}$`), { dentro: await membros(p) });
  await p.clica('button', 'Atribuir cargo');
  await p.clica('button', cargo);
  await p.tecla('Escape');
  await p.some('dialog', `Perfil de ${nome}`);
}

/** Pelo botão de opções do canal. */
export async function noCanal(p, canal, acao) {
  await p.clica('button', new RegExp(`^${canal}`), { botao: 'right' });
  await p.clica('menuitem', acao);
}

export async function criaCanal(p, nome, tipo = 'Texto', { modo, turno, soLeitura } = {}) {
  await p.clica('button', 'Criar canal');
  await p.clica('radio', tipo);
  await p.escreveEm('Nome', nome);
  if (modo !== undefined) await p.escolhe('Modo de fala', modo);
  if (turno !== undefined) await p.escreveEm('Duração do turno (segundos)', String(turno));
  if (soLeitura === true) await p.clica('switch', 'Somente leitura');
  await p.clica('button', 'Criar canal', { dentro: await p.acha('dialog', 'Criar canal') });
  await p.some('dialog', 'Criar canal');
}

/** Abre um canal de texto. */
export async function vaiPara(p, canal) {
  await p.clica('button', new RegExp(`^${canal}`));
  await p.acha('textbox', `Conversar em #${canal}`);
}

/** Pelo perfil de alguém da comunidade que está aberta. Deixa a conversa aberta. */
export async function pedeConversa(p, nome) {
  await noMembro(p, nome, 'Enviar pedido de conversa');
  await p.clica('button', 'Enviar pedido', { dentro: await p.acha('dialog', /^Enviar pedido/) });
  await p.acha('region', `Conversa com ${nome}`);
}

/** Abre a conversa com alguém que já está na lista. */
export async function vaiParaConversa(p, nome) {
  await p.clica('button', /^Conversas diretas/);
  await p.clica('button', new RegExp(`^${nome} .*@`), { dentro: await p.acha('navigation', 'Conversas') });
  await p.acha('region', `Conversa com ${nome}`);
}

/** Pelo menu de opções da conversa aberta. */
export async function naConversa(p, nome, acao) {
  await p.clica('button', 'Ações da conversa', { dentro: await p.acha('region', `Conversa com ${nome}`) });
  await p.clica('menuitem', acao);
}

/** De dentro da conversa: um liga, e o outro atende. */
export async function liga(quem, aQuem) {
  await quem.clica('button', 'Ligar');
  await aQuem.clica('button', 'Atender', { dentro: await aQuem.acha('dialog', quem.nome) });
  await aQuem.acha('button', 'Desligar');
}

/** Clica na sala e espera a chamada abrir. */
export async function entraNaVoz(p, sala) {
  await p.clica('button', new RegExp(`^${sala}`));
  await p.acha('button', 'Sair da chamada');
}
