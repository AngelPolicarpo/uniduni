/** Abre o AppImage local sem FUSE, em uma rede isolada e com um perfil descartável. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { laboratorio } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';

const raiz = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8'));
const pacote = process.argv[2] ? path.resolve(process.argv[2]) : path.join(raiz, 'release', `Uniduni-${version}-linux-x86_64.AppImage`);
const anterior = process.argv[3] ? path.resolve(process.argv[3]) : null;

await laboratorio('pacote-linux', async (lab) => {
  lab.rede.casa('praia');
  lab.passo(`extraindo ${path.basename(pacote)}`);
  execFileSync(pacote, ['--appimage-extract'], { cwd: lab.dir, stdio: ['ignore', 'ignore', 'inherit'] });
  const executavel = path.join(lab.dir, 'squashfs-root', 'AppRun');
  const origem = path.join(lab.dir, 'anterior');
  if (anterior) {
    fs.mkdirSync(origem);
    execFileSync(anterior, ['--appimage-extract'], { cwd: origem, stdio: ['ignore', 'ignore', 'inherit'] });
    lab.passo(`iniciando com ${path.basename(anterior)}`);
  }
  const ana = await lab.pessoa('Ana', { casa: 'praia', executavel: anterior ? path.join(origem, 'squashfs-root', 'AppRun') : executavel, abre: false });
  // Sem chaveiro no laboratório. Evita que o Electron se relance à procura de um
  // e perca a conexão com o roteiro. O aviso e o aceite passam pela tela real.
  fs.writeFileSync(path.join(ana.dados, 'keystore-backend-probe'), JSON.stringify({ tentados: [], esgotadoEm: Date.now() }));
  await ana.abre();
  await ana.escreveEm('Nome de exibição', 'Ana');
  await ana.clica('button', 'Criar identidade');
  await ana.clica('checkbox', 'Entendo os riscos');
  await ana.clica('button', 'Continuar');
  await ana.acha('button', 'Criar ou entrar numa comunidade');
  lab.passo('identidade criada no pacote');
  await g.criaComunidade(ana, 'Praia');
  const texto = 'Escrevi no AppImage';
  await g.vaiPara(ana, 'geral');
  await ana.ate(() => ana.avalia('document.activeElement.matches("textarea[data-compositor]")'), 'foco no canal de texto');
  await ana.digita(texto);
  await ana.tecla('Enter');
  await g.mensagem(ana, texto);
  await g.colaImagem(ana, { semFoco: true });
  await ana.tecla('Enter');
  const imagemColada = () => ana.avalia('document.querySelector(\'img[alt="imagem-colada.png"]\')?.naturalWidth === 16');
  await ana.ate(imagemColada, 'a imagem enviada com Ctrl+V e Enter');
  lab.passo('imagem colada sem legenda no canal');
  const notas = async () => {
    await ana.clica('button', /^Conversas diretas/);
    await ana.clica('button', 'Notas');
    await ana.acha('textbox', 'Escrever nota');
  };
  await notas();
  await ana.escreveEm('Escrever nota', 'Lembrete local do AppImage');
  await ana.tecla('Enter');
  await ana.acha('button', 'Fixar nota');
  await ana.clica('button', 'Fixar nota');
  await ana.acha('button', 'Desafixar nota');
  if (anterior) {
    await g.vaiParaComunidade(ana, 'Praia');
    lab.confere((await ana.fecha()).codigo === 0, 'fecha o pacote anterior');
    ana.executavel = executavel;
    await ana.abre();
    await g.mensagem(ana, texto);
    await ana.ate(imagemColada, 'imagem preservada na atualização');
    await notas();
    await ana.le('Lembrete local do AppImage');
    await ana.acha('button', 'Desafixar nota');
    lab.passo('perfil, conversa, imagem e nota do pacote anterior disponíveis no novo');
  }
  await ana.clica('button', 'Salas e categorias');
  await ana.clica('menuitem', 'Criar sala privada');
  await ana.escreveEm('Nome da sala', 'Café da tarde');
  await ana.clica('button', 'Criar sala');
  const link = (await ana.acha('textbox', 'Link de convite')).valor;
  await ana.clica('button', 'Abrir sala');
  await ana.acha('textbox', 'Conversar em Café da tarde');
  await g.manda(ana, 'Lembrete da sala');
  await g.mensagem(ana, 'Lembrete da sala');
  await ana.clica('button', 'Sala privada Café da tarde', { botao: 'right' });
  await ana.clica('menuitem', 'Fixar sala');
  await ana.clica('button', 'Sala privada Café da tarde', { botao: 'right' });
  await ana.clica('menuitem', 'Mover para categoria');
  await ana.clica('button', 'Nova categoria');
  await ana.escreveEm('Nome da categoria', 'Encontros');
  await ana.clica('button', 'Criar categoria');
  await ana.acha('button', 'Sala privada Café da tarde', { dentro: await ana.acha('region', 'Encontros') });
  await g.vaiParaComunidade(ana, 'Praia');
  lab.confere((await ana.fecha()).codigo === 0, 'fecha depois de escrever');
  await ana.abre();
  await g.mensagem(ana, texto);
  await ana.ate(imagemColada, 'a imagem enviada antes do reinício');
  await notas();
  await ana.le('Lembrete local do AppImage');
  await ana.acha('button', 'Desafixar nota');
  lab.passo('nota e fixação preservadas após reiniciar o pacote');
  await ana.clica('button', 'Sala privada Café da tarde', { dentro: await ana.acha('region', 'Encontros') });
  await g.mensagem(ana, 'Lembrete da sala');
  await ana.clica('button', 'Sala privada Café da tarde', { botao: 'right' });
  await ana.acha('menuitem', 'Desafixar sala');
  await ana.tecla('Escape');
  await ana.clica('button', 'Participantes da sala');
  await ana.clica('button', 'Convidar');
  lab.confere((await ana.acha('textbox', 'Link de convite')).valor === link, 'sala, categoria, fixação, mensagem e convite preservados ao reiniciar');
  await ana.clica('button', 'Revogar convite');
  await ana.acha('button', 'Convidar');
  await ana.clica('button', 'Convidar');
  lab.confere((await ana.acha('textbox', 'Link de convite')).valor !== link, 'revogar e gerar outro convite');
  lab.confere((await ana.fecha()).codigo === 0, 'lê a mensagem depois de reabrir e fecha normalmente');
});
