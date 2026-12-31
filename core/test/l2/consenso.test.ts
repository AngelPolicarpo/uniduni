import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { No } from '../../ensaios/apoio/no.ts';
import { ate, liga, type Fio } from '../../ensaios/apoio/rede.ts';
import { TAG } from '../../src/l1/ordem/index.ts';
import { NaoEscreve } from '../../src/l2/consenso/index.ts';

it('quem recebeu e depois perdeu a escrita entre duas rondas respeita a escolha mais recente', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retoma-'));
  const nos: No[] = [];
  const fios: Fio[] = [];
  const abre = async (nome: string, chave: Buffer | null, conta?: No) => {
    const no = await No.abre(path.join(dir, nome), { nome, chave, aviso: 60, ack: 40, ...(conta ? { par: conta.par } : {}) });
    nos.push(no);
    return no;
  };
  try {
    const ana = await abre('ana', null);
    await ana.cria();
    const bia = await abre('bia', ana.chave);
    const copia = await abre('copia', ana.chave, bia);
    const escritor = (no: No) => no.base.firme.escritorDe.get(bia.id);
    const ligaComAna = (no: No) => {
      fios.at(-1)?.corta();
      fios.push(liga(ana, no));
    };
    ligaComAna(bia);
    await ana.recebe(await bia.pedido(await ana.convida('grupo')));
    assert.ok(await ate(() => escritor(bia) === bia.writer, 8_000), 'Bia entrou');

    // A cópia pede para escrever e só volta a conferir a situação depois da segunda troca.
    ligaComAna(copia);
    const proprio = copia.base.proprio;
    const cuida = proprio.cuida.bind(proprio);
    const pausa = t.mock.method(proprio, 'cuida', async () => {
      if (escritor(copia) !== copia.writer) await cuida();
    });
    proprio.retoma();
    assert.ok(await ate(() => escritor(copia) === copia.writer, 8_000), 'a cópia assumiu');
    ligaComAna(bia);
    assert.ok(await ate(() => bia.base.proprio.parado, 8_000), 'o original parou');
    bia.base.proprio.retoma();
    assert.ok(await ate(() => escritor(ana) === bia.writer && bia.base.writable, 8_000), 'Bia escolheu o original');
    const mensagem = await bia.manda('agora é aqui');
    assert.ok(await ate(() => ana.base.firme.ds.messages.has(mensagem), 8_000));

    ligaComAna(copia);
    assert.ok(await ate(() => proprio.parado || proprio.meus.length > 1, 8_000), 'a cópia soube da segunda troca');
    pausa.mock.restore();
    assert.ok(proprio.parado, 'a cópia não deve pedir outra troca sozinha');
    assert.equal(escritor(copia), bia.writer);
    // A pessoa ainda pode pedir explicitamente para passar a escrita de volta à cópia.
    proprio.retoma();
    assert.ok(await ate(() => escritor(ana) === copia.writer && copia.base.writable, 8_000));
    const resposta = await copia.manda('voltei à cópia');
    assert.ok(await ate(() => ana.base.firme.ds.messages.has(resposta), 8_000));
    ligaComAna(bia);
    assert.ok(await ate(() => bia.base.proprio.parado, 8_000));
    assert.equal(escritor(bia), copia.writer);
    assert.deepEqual(nos.flatMap((n) => n.erros), []);
  } finally {
    for (const fio of fios) fio.corta();
    await Promise.all(nos.map((n) => n.fecha()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('perder a escrita na ronda não derruba a próxima nem esconde falhas de disco', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ronda-'));
  const no = await No.abre(dir, { nome: 'Ana', aviso: 40 });
  try {
    await no.cria();
    const ordem = no.base;
    const antes = ordem.local.length;
    let vez = 0;
    t.mock.method(ordem.proprio, 'cuida', async () => {
      vez++;
      if (vez === 1) {
        const gravavel = t.mock.getter(ordem, 'writable', () => false);
        try {
          await ordem.append(Buffer.from([TAG.presenca]));
        } finally {
          gravavel.mock.restore();
        }
      }
      if (vez === 2) throw new Error('disco indisponível');
    });
    assert.ok(await ate(() => vez >= 3, 5_000));
    assert.deepEqual(no.erros, ['ronda: disco indisponível']);
    assert.equal(ordem.local.length, antes);
    const gravavel = t.mock.getter(ordem, 'writable', () => false);
    await assert.rejects(ordem.append(Buffer.from([TAG.presenca])), NaoEscreve);
    gravavel.mock.restore();
    await no.hora();
    assert.equal(ordem.local.length, antes + 1);
  } finally {
    await no.fecha();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
