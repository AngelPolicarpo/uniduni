/**
 * O que se ouve e se vê numa chamada, medido pelo que chega a cada computador, e não pelo que a tela diz.
 */

import { setTimeout as espera } from 'node:timers/promises';

/** As linhas de cada ligação, na ordem em que `frontend/src/live/par.ts` as abre. */
export const LINHA = { voz: '0', camera: '1', tela: '2', somDaTela: '3' };

/** Em 300 ms uma voz traz bem mais; uma linha calada, só os sinais de que a ligação vive. */
const VOZ_BYTES = 200;
/** Em um segundo, um vídeo traz bem mais; um parado, nada. */
const VIDEO_BYTES = 1_500;

const deCada = async (p, linha, ms) => (await p.trafego(ms)).map((l) => l.entra[linha]?.bytes ?? 0);

/** De quantas pessoas chega som agora. */
export async function ouvidas(p) {
  return (await deCada(p, LINHA.voz, 300)).filter((b) => b > VOZ_BYTES).length;
}

/** Espera ouvir exatamente `n` pessoas. */
export function ouve(p, n, ms) {
  return p.ate(async () => (await ouvidas(p)) === n, `ouvir ${n}`, ms);
}

/** Espera que todos em `quem` ouçam todos os outros. */
export function todosSeOuvem(quem, ms) {
  return Promise.all(quem.map((p) => ouve(p, quem.length - 1, ms)));
}

/** De quantas pessoas chega imagem agora, pela câmera ou pela tela. */
export async function vistas(p, linha) {
  return (await deCada(p, linha, 1_000)).filter((b) => b > VIDEO_BYTES).length;
}

export function ve(p, linha, n, ms) {
  return p.ate(async () => (await vistas(p, linha)) === n, `ver ${n} na linha ${linha}`, ms);
}

/** A tela da Ana pode chegar por RTP ou pelo canal de dados. Medir o que aparece no vídeo. */
async function amostraDaTela(p) {
  return p.avalia(`(() => {
    const v = document.querySelector('video[aria-label="Tela de Ana"]');
    if (!v?.videoWidth || v.paused || !v.srcObject) return null;
    const q = v.getVideoPlaybackQuality();
    return { fonte: v.srcObject.id, quadros: q.totalVideoFrames - q.droppedVideoFrames };
  })()`);
}

export async function fotos(p) {
  return (await amostraDaTela(p))?.quadros ?? 0;
}

export async function movimento(p) {
  let a;
  await p.ate(async () => {
    a = await amostraDaTela(p);
    return a?.quadros > 0;
  }, 'primeiro quadro em reprodução', 3500);
  await espera(1600);
  let b = await amostraDaTela(p);
  // O contador recomeça ao passar da ligação direta para a cooperativa.
  // Nesse caso, exija dois pontos de medição na nova fonte.
  if (b && b.fonte !== a.fonte) {
    a = b;
    await espera(1600);
    b = await amostraDaTela(p);
  }
  if (!b || a.fonte !== b.fonte || b.quadros <= a.quadros) {
    throw new Error(`${p.nome} sem movimento contínuo (${a.quadros}, ${b?.quadros ?? 0})`);
  }
}

/** Quanto de som, e não só de pacotes, chega em um segundo: some com o silêncio, cresce com a música. */
export async function energia(p, linha = LINHA.voz) {
  return (await p.trafego(1_000)).reduce((a, l) => a + (l.entra[linha]?.energia ?? 0), 0);
}

/** Do que se ouviu em `ms`, quantos por cento o navegador teve de inventar, porque não chegou a tempo. O pior de todos. */
export async function falhas(p, ms = 4_000) {
  const vozes = (await p.trafego(ms)).map((l) => l.entra[LINHA.voz]).filter((m) => m?.amostras > 0);
  // Sem amostras não há voz. Contar isso como 0% esconderia uma queda da ligação.
  if (!vozes.length) return 100;
  return Math.max(...vozes.map((m) => (100 * m.inventadas) / m.amostras));
}

/** Por onde vai cada ligação que funciona: `host`, `srflx`, `prflx` (direto) ou `relay` (pelo Uniduni). */
export async function caminhos(p) {
  return (await p.ligacoes()).filter((l) => l.estado === 'connected').map((l) => ({ tipo: l.caminho?.daqui, pelo: l.caminho?.pelo, ida: Math.round((l.caminho?.ida ?? 0) * 1_000) }));
}

/** Quantas ligações estão abertas, e quantas funcionam. */
export async function ligacoes(p) {
  const l = await p.ligacoes();
  return { abertas: l.length, ligadas: l.filter((x) => x.estado === 'connected').length };
}

/** O que toca neste computador: a voz de cada um, e a que volume. */
export function saidas(p) {
  return p.avalia('__lab.sons.filter((a) => a.srcObject !== null).map((a) => ({ mudo: a.muted, volume: a.volume, tocando: !a.paused }))');
}

async function ajustarVolume(p, seletor, valor) {
  await p.avalia(`(() => {
    const el = document.querySelector(${JSON.stringify(seletor)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${valor}');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}

export async function confereMusica(de, para) {
  const nivel = () => para.avalia('__lab.nivelDaMusica()');
  // Isole o sinal de teste pelo controle do perfil. Iniciar a música deixa a voz como estava.
  await de.acha('button', 'Desligar Modo Música');
  await de.clica('button', 'Silenciar microfone', { dentro: await de.acha('group', 'Controles do usuário') });
  await de.clica('button', 'Ajustes do Modo Música');
  await de.acha('slider', 'Volume da música');
  await para.ate(async () => (await nivel()) > 0.18, 'ouvir o sinal da música');
  const amostras = [await nivel(), await nivel(), await nivel()];
  console.log('  nível da música a 100%', amostras.map((n) => n.toFixed(3)));
  if (amostras.some((n) => Math.abs(n - 0.255) > 0.04)) throw new Error('a música oscilou ou perdeu volume');
  const controle = 'dialog[open] input[type=range]';
  await ajustarVolume(de, controle, 200);
  // O primeiro intervalo depois do gesto pode misturar amostras antigas e
  // novas na fila do WebRTC. Registre a transição e meça o patamar seguinte.
  const transicao = await nivel();
  const dobro = [await nivel(), await nivel(), await nivel()];
  console.log('  transição', transicao.toFixed(3), 'e nível da música a 200%', dobro.map((n) => n.toFixed(3)));
  await de.clica('button', 'Voltar a 100%');
  await de.tecla('Escape');
  await de.some('dialog', 'Ajustes do Modo Música');
  await de.clica('button', 'Ativar microfone');
  if (dobro.some((n) => Math.abs(n - 0.51) > 0.08)) throw new Error('o reforço da música não se manteve');
}

/** O controle local precisa mudar o áudio real da tela, sem alterar as vozes. */
export async function confereVolumeDaTela(de, p) {
  const nivel = () => p.avalia('__lab.nivelDaTela()');
  const vozes = JSON.stringify(await saidas(p));
  const original = await nivel();
  if (original < 0.03) throw new Error(`o vídeo chegou sem áudio mensurável (${original})`);
  await de.passaPor('Video', /^Sua tela/);
  await de.clica('button', 'Volume enviado com a tela');
  await de.acha('slider', 'Volume enviado com a tela');
  await ajustarVolume(de, 'dialog[open] input[type=range]', 50);
  const metade = await nivel();
  console.log('  nível da tela com envio a 50%', metade.toFixed(3));
  if (Math.abs(metade / original - 0.5) > 0.1) throw new Error('o volume enviado não chegou à outra ponta');
  await de.clica('button', 'Voltar a 100%');
  await de.tecla('Escape');
  await p.passaPor('Video', /^Tela de /);
  await p.clica('button', /^Volume da transmissão de /);
  await p.acha('slider', 'Volume da transmissão');
  await ajustarVolume(p, 'dialog[open] input[type=range]', 200);
  const dobro = await nivel();
  if (dobro < original * 1.7 || dobro > original * 2.3) throw new Error(`reforço incorreto (${original} → ${dobro})`);
  await p.clica('button', 'Silenciar');
  await p.acha('button', 'Reativar som');
  if (await nivel() !== 0) throw new Error('a tela continua tocando depois de silenciar');
  await p.clica('button', 'Voltar a 100%');
  await p.tecla('Escape');
  const voltou = await nivel();
  if (Math.abs(voltou / original - 1) > 0.15 || JSON.stringify(await saidas(p)) !== vozes) {
    throw new Error(`o volume original da tela ou das vozes mudou (${original} → ${voltou})`);
  }
  console.log('  nível da tela a 100%, 200% e 100%', [original, dobro, voltou].map((n) => n.toFixed(3)));
}
