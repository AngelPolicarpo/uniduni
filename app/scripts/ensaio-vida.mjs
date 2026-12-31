/**
 * O que acontece com o programa ao longo do tempo: fechar e abrir sem ninguém por perto, faltar luz no meio de uma frase, o
 * núcleo cair, o disco encher, o relógio estar errado, a conta ir para outro computador, a pasta ser copiada, e o quanto ele
 * gasta parado. Em nenhum desses casos se perde o que alguém escreveu.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { laboratorio, espera } from './lab/index.mjs';
import * as g from './lab/gestos.mjs';

const COMUNIDADE = 'Vale do Código';
const FRASE = 'três tigres tristes comem trigo';
const resumo = (arquivo) => crypto.createHash('sha256').update(fs.readFileSync(arquivo)).digest('hex');
/** Os textos que casam com `qual`, na ordem em que estão na tela. */
const naTela = async (p, qual) => (await p.texto()).match(qual) ?? [];
const chega = (quem, texto, ms) => Promise.all(quem.map((p) => g.mensagem(p, texto, { ms })));

await laboratorio('vida', async (lab) => {
  lab.rede.casa('praia');
  lab.rede.casa('serra');
  lab.rede.casa('ilha', 'celular');
  // O disco cheio faz o núcleo se queixar de si mesmo, que é o que se quer.
  lab.provoca = /^storage$/;
  const [ana, bia] = await Promise.all([lab.pessoa('Ana', { casa: 'praia' }), lab.pessoa('Bia', { casa: 'serra' })]);
  const naComunidade = async (p) => { await g.vaiParaComunidade(p, COMUNIDADE); await p.acha('textbox', 'Conversar em #geral'); };
  await Promise.all([ana, bia].map((p) => g.criaIdentidade(p)));
  await g.criaComunidade(ana, COMUNIDADE);
  const convite = await g.criaConvite(ana, COMUNIDADE);
  await g.entra(bia, convite, COMUNIDADE);
  const arquivo = path.join(lab.dir, 'receita.pdf');
  fs.writeFileSync(arquivo, crypto.randomBytes(400_000));
  await g.anexa(ana, arquivo, 'a receita');
  await g.baixa(bia, 'a receita');
  await g.pedeConversa(ana, 'Bia');
  await g.manda(ana, 'só entre nós');
  await bia.clica('button', /^Conversas diretas/);
  await bia.clica('button', 'Aceitar');
  await g.mensagem(bia, 'só entre nós');
  await Promise.all([ana, bia].map(naComunidade));

  lab.passo('— parado');
  await espera(15_000);
  for (const p of [ana, bia]) {
    const antes = lab.rede.bytes(p.nome);
    const { cpu, memoriaMb } = await p.consumo(10_000);
    const depois = lab.rede.bytes(p.nome);
    const rede = (depois.entra + depois.sai - antes.entra - antes.sai) / 10 / 1_000;
    lab.confere(cpu <= 5 && memoriaMb <= 450 && rede < 3, `aberto sem fazer nada, o app da ${p.nome} usa ${cpu}% de um processador, ${memoriaMb} MB e ${rede.toFixed(1)} KB/s de internet`);
  }

  lab.passo('— fechar e abrir');
  for (const p of [ana, bia]) {
    const { ms, codigo } = await p.fecha();
    lab.confere(codigo === 0 && ms < 3_000, `o app da ${p.nome} fecha direito (${ms} ms)`);
  }
  await lab.fato('a Ana abre sem ninguém por perto, e lê tudo o que já lia', async () => {
    await ana.abre();
    await g.mensagem(ana, 'a receita');
  }, { ate: 6_000 });
  await g.manda(ana, 'a Ana escreveu sozinha');
  await lab.fato('o que ela escreve fica, e a tela diz que ainda não chegou a ninguém', () => ana.le('Ainda não chegou a ninguém'), { ate: 6_000 });
  await ana.fecha();
  await bia.abre();
  await g.manda(bia, 'a Bia também');
  await espera(1_500);
  await ana.abre();
  await lab.fato('quando se encontram, cada uma lê o que a outra escreveu sozinha', async () => {
    await chega([ana, bia], 'a Ana escreveu sozinha');
    await chega([ana, bia], 'a Bia também');
    await Promise.all([ana, bia].map((p) => p.naoLe('Ainda não chegou a ninguém')));
  }, { ate: 8_000 });
  const juntas = await Promise.all([ana, bia].map((p) => naTela(p, /a (Ana escreveu sozinha|Bia também)/g)));
  lab.confere(juntas[0].join() === juntas[1].join() && juntas[0].length === 2, 'e as duas veem na mesma ordem', juntas);

  lab.passo('— falta luz');
  for (let vez = 1; vez <= 3; vez++) {
    for (let i = 1; i <= 8; i++) await g.manda(ana, `antes da luz ${vez}.${i}`);
    await g.mensagem(ana, `antes da luz ${vez}.8`);
    await ana.mata();
    for (let i = 1; i <= 3; i++) await g.manda(bia, `no escuro ${vez}.${i}`);
    await ana.abre();
    await lab.fato(`${vez}ª vez: tudo o que a Ana tinha escrito está lá, e o que a Bia escreveu enquanto isso também`, async () => {
      await chega([ana, bia], `antes da luz ${vez}.8`);
      await chega([ana, bia], `no escuro ${vez}.3`);
      const lidas = await Promise.all([ana, bia].map((p) => naTela(p, new RegExp(`(antes da luz|no escuro) ${vez}\\.\\d`, 'g'))));
      if (lidas.some((l) => l.length !== 11) || lidas[0].join() !== lidas[1].join()) throw new Error(JSON.stringify(lidas));
    }, { ate: 9_000 });
  }

  lab.passo('— o núcleo cai');
  ana.mataNucleo();
  await g.manda(ana, 'escrita na queda');
  await lab.fato('ele volta sozinho, e o que se escreveu enquanto isso chega', () => chega([bia], 'escrita na queda', 25_000), { ate: 8_000 });
  lab.confere((await naTela(ana, /escrita na queda/g)).length === 1 && (await naTela(bia, /escrita na queda/g)).length === 1, 'uma vez só');
  await ana.recarrega();
  await lab.fato('recarregada, a tela volta aonde estava', () => g.mensagem(ana, 'escrita na queda'), { ate: 6_000 });
  await g.manda(ana, 'depois de recarregar');
  await lab.fato('e funciona', () => chega([bia], 'depois de recarregar'), { ate: 3_000 });

  lab.passo('— o disco enche');
  const caio = await lab.pessoa('Caio', { casa: 'ilha', disco: 400 });
  await g.criaIdentidade(caio);
  await g.entra(caio, convite, COMUNIDADE);
  const soltaODisco = caio.encheODisco();
  for (let i = 1; i <= 3; i++) await g.manda(caio, `sem espaço ${i}`);
  await lab.fato('a tela diz que o disco encheu', () => caio.le('O disco está cheio, e o Uniduni parou de gravar.'), { ate: 8_000 });
  await g.manda(bia, 'enquanto isso');
  await espera(3_000);
  soltaODisco();
  await lab.fato('com espaço de novo, ele volta sozinho', () => caio.naoLe('O disco está cheio', 40_000), { ate: 20_000 });
  await lab.fato('lê o que os outros escreveram', () => chega([caio], 'enquanto isso', 40_000), { ate: 10_000 });
  await g.manda(caio, 'agora com espaço');
  await lab.fato('e escreve', () => chega([ana, bia], 'agora com espaço'), { ate: 4_000 });
  const doCaio = await Promise.all([caio, ana].map((p) => naTela(p, /sem espaço \d/g)));
  lab.passo(`        escritas sem espaço que a Ana recebeu: ${doCaio[1].length}, e que o Caio vê: ${doCaio[0].length}`);
  await caio.fecha();

  lab.passo('— relógio errado');
  const duda = await lab.pessoa('Duda', { casa: 'praia', env: { LAB_RELOGIO: String(3 * 3_600_000) } });
  await g.criaIdentidade(duda);
  await g.entra(duda, convite, COMUNIDADE);
  await lab.fato('com o relógio 3 horas adiantado, a tela avisa', () => duda.le('O relógio deste computador está 3 horas adiantado.'), { ate: 10_000 });
  await g.manda(duda, 'que horas são?');
  await chega([ana], 'que horas são?');
  await g.manda(ana, 'hora do café');
  await chega([duda, bia], 'hora do café');
  const ordem = await Promise.all([ana, bia, duda].map((p) => naTela(p, /que horas são\?|hora do café/g)));
  lab.confere(ordem.every((o) => o.join() === 'que horas são?,hora do café'), 'a conversa fica na ordem para todos', ordem);
  const linha = await g.mensagem(ana, 'que horas são?');
  const [, hora] = /(\d\d:\d\d)$/.exec(linha.nome) ?? [];
  const agora = await ana.avalia(`[-1, 0, 1].map((m) => new Date(Date.now() + m * 60_000).toTimeString().slice(0, 5))`);
  lab.confere(agora.includes(hora), `e o que ela escreve chega com a hora certa (${hora})`, linha.nome);
  await duda.fecha();

  lab.passo('— outro computador');
  await bia.clica('button', 'Configurações de conta');
  await bia.clica('button', /^Fazer backup/);
  await bia.escreveEm('Frase secreta', FRASE);
  await bia.escreveEm('Repita a frase secreta', FRASE);
  await bia.clica('button', 'Salvar backup');
  await bia.le('Backup da identidade salvo');
  const salvo = bia.caixasVistas().findLast((c) => c.tipo === 'salvar').filePath;
  await bia.clica('button', 'Fechar configurações');
  const nova = await lab.pessoa('Bia noutro', { casa: 'ilha' });
  nova.responde({ abrir: salvo });
  await nova.clica('button', 'Restaurar a partir de um backup');
  await nova.escreveEm('Frase secreta do backup', 'uma frase errada');
  await nova.clica('button', 'Escolher o arquivo e restaurar');
  await lab.fato('com a frase errada, o backup não abre, e a tela diz', () => nova.le(/frase/i), { ate: 8_000 });
  await nova.escreveEm('Frase secreta do backup', FRASE);
  await nova.clica('button', 'Escolher o arquivo e restaurar');
  await lab.fato('com a certa, a comunidade volta, com tudo o que foi escrito', async () => {
    await g.vaiParaComunidade(nova, COMUNIDADE);
    await chega([nova], 'hora do café', 40_000);
  }, { ate: 20_000 });
  await lab.fato('com os dois abertos, um deles diz que a conta está em outro computador', async () => {
    await bia.ate(async () => (await Promise.all([bia, nova].map((p) => p.quantos('button', 'Usar neste computador')))).some((n) => n > 0), 'um dos dois parar', 60_000);
  }, { ate: 30_000 });
  const [parado, outro] = (await bia.quantos('button', 'Usar neste computador')) > 0 ? [bia, nova] : [nova, bia];
  await parado.clica('button', 'Usar neste computador');
  await lab.fato('"Usar neste computador" traz a escrita para cá, e o outro para', async () => {
    await parado.acha('textbox', 'Conversar em #geral');
    await g.manda(parado, 'agora é aqui');
    await chega([ana], 'agora é aqui');
    await outro.acha('button', 'Usar neste computador');
  }, { ate: 20_000 });
  await nova.fecha();
  await bia.reabre();
  // Ao reabrir, a página pode aparecer antes de o núcleo ler de quem era a vez.
  if (outro === bia) await bia.clica('button', 'Usar neste computador');
  await g.manda(bia, 'de volta ao de sempre');
  await lab.fato('fechado o novo, o de sempre volta a escrever', () => chega([ana], 'de volta ao de sempre', 40_000), { ate: 15_000 });

  lab.passo('— a pasta copiada');
  await ana.fecha();
  const copia = await lab.pessoa('Ana copiada', { casa: 'praia', abre: false });
  fs.cpSync(ana.dados, copia.dados, { recursive: true });
  fs.renameSync(ana.dados, path.join(ana.dir, 'disco-antigo'));
  lab.rede.semWifi(copia.nome);
  await copia.abre();
  await lab.fato('noutro disco, o Uniduni abre com tudo', () => chega([copia], 'de volta ao de sempre'), { ate: 6_000 });
  await lab.fato('sem rede nem o disco antigo, o arquivo abre inteiro na nova pasta', async () => {
    const deNovo = await g.mostraNaPasta(copia, 'a receita');
    return deNovo.startsWith(copia.dados + path.sep) && resumo(deNovo) === resumo(arquivo);
  });
  lab.rede.comWifi(copia.nome);
  await g.manda(copia, 'do disco novo');
  await lab.fato('e escreve', () => chega([bia], 'do disco novo', 40_000), { ate: 10_000 });
  await g.manda(bia, 'chegou');
  await lab.fato('e lê', () => chega([copia], 'chegou'), { ate: 3_000 });
  await g.vaiParaConversa(copia, 'Bia');
  await g.manda(copia, 'por aqui também');
  await g.vaiParaConversa(bia, 'Ana');
  await lab.fato('inclusive na conversa direta', () => chega([bia], 'por aqui também', 40_000), { ate: 10_000 });
  await naComunidade(copia);

  lab.passo('— mais de uma conta');
  await copia.clica('button', 'Configurações de conta');
  await copia.clica('button', 'Adicionar conta');
  await g.criaIdentidade(copia, 'Ana do trabalho');
  await g.criaComunidade(copia, 'Trabalho');
  await g.manda(copia, 'só do trabalho');
  lab.confere(await copia.quantos('button', new RegExp(`^${COMUNIDADE}`)) === 0, 'uma conta não vê as comunidades da outra');
  await copia.clica('button', 'Configurações de conta');
  await copia.clica('button', 'Trocar para Ana');
  await lab.fato('de volta à primeira, está tudo lá', async () => {
    await g.vaiParaComunidade(copia, COMUNIDADE);
    await chega([copia], 'chegou');
  }, { ate: 8_000 });
  await copia.reabre();
  await lab.fato('e o app abre na conta em que foi fechado', () => chega([copia], 'chegou'), { ate: 6_000 });
});
