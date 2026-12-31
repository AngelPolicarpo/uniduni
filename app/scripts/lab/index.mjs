/**
 * O laboratório: o app de verdade, aberto em várias cópias, cada uma na sua casa de uma internet de
 * mentira, e um roteiro que faz o que as pessoas fariam.
 *
 *     import { laboratorio } from './lab/index.mjs';
 *     await laboratorio('voz', async (lab) => {
 *       lab.rede.casa('praia');
 *       const ana = await lab.pessoa('Ana', { casa: 'praia' });
 *       await ana.clica('button', 'Criar comunidade');
 *       lab.confere(…, 'as três se ouvem');
 *     });
 *
 * Quando algo falha, fica uma foto da tela de cada um e o registro do app, na pasta que ele diz. `LAB_PASTA` escolhe onde
 * (cada pessoa ocupa centenas de MB enquanto o ensaio roda), e `LAB_GUARDA=1` guarda tudo, também quando ele passa.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Pessoa } from './pessoa.mjs';
import { Rede, isola } from './rede.mjs';

export { setTimeout as espera } from 'node:timers/promises';

class Laboratorio {
  #de = Date.now();
  pessoas = [];
  falhas = [];
  /** Os erros que o próprio ensaio provoca não o reprovam: `lab.provoca = /^storage$/`. */
  provoca = null;

  constructor(nome, rede) {
    this.rede = rede;
    const onde = process.env.LAB_PASTA ?? os.tmpdir();
    fs.mkdirSync(onde, { recursive: true });
    this.dir = fs.mkdtempSync(path.join(onde, `lab-${nome}-`));
    this.fotos = this.dir;
    // Quem está de fora do Uniduni só entra num ensaio que queira medir isso.
    this.env = { P2P_BOOTSTRAP: rede.descoberta, P2P_STUN_SERVERS: ',' };
  }

  async pessoa(nome, { casa, abre = true, ...opcoes }) {
    const p = new Pessoa(this, { nome, comando: this.rede.pessoa(nome, casa), dir: path.join(this.dir, nome), ...opcoes });
    this.pessoas.push(p);
    if (abre) await p.abre();
    return p;
  }

  /** Desde o começo do ensaio. */
  segundos() {
    return ((Date.now() - this.#de) / 1000).toFixed(2).padStart(7);
  }

  passo(texto) {
    console.log(`${this.segundos()} s  ${texto}`);
  }

  /** Um fato que o ensaio confere. Falso, ele segue até o fim e reprova: os outros fatos também interessam. */
  confere(verdade, texto, detalhe) {
    if (!verdade) this.falhas.push(texto);
    this.passo(`${verdade ? 'ok   ' : 'FALHA'} ${texto}${verdade || detalhe === undefined ? '' : `\n${typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe, null, 1)}`}`);
    return verdade;
  }

  /**
   * Um passo que precisa dar certo, com o tempo que levou. `ate` é o quanto ele pode levar. Se falha, o ensaio segue: o que
   * vem depois também interessa.
   */
  async fato(texto, faz, { ate = Infinity } = {}) {
    const de = performance.now();
    try {
      const r = await faz();
      const ms = Math.round(performance.now() - de);
      this.confere(r !== false && ms <= ate, `${texto} (${ms} ms)`, ms > ate ? `o limite é ${ate} ms` : undefined);
      return r;
    } catch (e) {
      this.confere(false, texto, e.message);
      await this.retrata(`falha-${this.falhas.length}`);
      return undefined;
    }
  }

  async retrata(nome) {
    for (const p of this.pessoas) if (p.aberta) await p.foto(`${nome}-${p.nome}`).catch(() => undefined);
  }

  async fecha() {
    for (const p of this.pessoas) await p.mata();
    await this.rede.fecha();
    for (const p of this.pessoas) p.desmontaDisco();
  }
}

/** Do que falhou ficam as fotos e os registros. O resto são os bancos e o cache do navegador, que ninguém vai ler. */
function enxuga(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) enxuga(f);
    else if (!/\.(png|jsonl|ndjson)$|^(app|tela)\.log$/.test(e.name)) fs.rmSync(f);
  }
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

export async function laboratorio(nome, roteiro) {
  isola();
  const lab = new Laboratorio(nome, await Rede.cria());
  try {
    await roteiro(lab);
    for (const p of lab.pessoas) {
      const nucleo = p.registro().filter((l) => l.level === 'error' && !lab.provoca?.test(l.scope)).map((l) => JSON.stringify(l));
      const erros = [...p.erros, ...nucleo];
      lab.confere(erros.length === 0, `nenhum erro com ${p.nome}`, erros.slice(0, 5).join('\n'));
    }
  } catch (e) {
    lab.falhas.push(e.message);
    console.error(e);
  }
  const passou = lab.falhas.length === 0;
  if (!passou) await lab.retrata('falha');
  await lab.fecha();
  if (process.env.LAB_GUARDA !== '1') {
    if (passou) fs.rmSync(lab.dir, { recursive: true, force: true });
    else enxuga(lab.dir);
  }
  if (fs.existsSync(lab.dir)) console.log(`\nregistros e fotos: ${lab.dir}`);
  console.log(passou ? `\n${nome}: APROVADO` : `\n${nome}: REPROVADO\n  · ${lab.falhas.join('\n  · ')}`);
  process.exit(passou ? 0 : 1);
}
