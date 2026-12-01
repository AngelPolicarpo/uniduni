// §27.3 — "Verificação obrigatória em CI" (escopo na emenda de 2026-12-01, B82).
//
// A seção declarava o teste desde a v2 e ele não existia. Escrito ao pé da letra ("todo
// `SCREAMING_SNAKE`"), falharia no primeiro dia — pega os códigos de erro, nomes que não
// são do Uniduni e o mesmo nome com e sem `P2P_`. A emenda fixou o que se confere:
//
//   1. Do texto para §27: todo nome entre crases, fora de texto riscado e fora de §27, tem
//      casa em §27 (`X` e `P2P_X` são o mesmo nome; `E_*` tem catálogo próprio em §20.2).
//   2. O "vice-versa" é a tabela de §27.2 contra o registro do núcleo (`VARIAVEIS`): cada
//      linha viva com prefixo `P2P_` tem entrada, e cada entrada tem linha. É a metade que
//      teria pegado o B82 — variável declarada e lida em lugar nenhum.
//
// Verificado por mutação: tirar `P2P_REJECTED_LOG_MAX` do registro derruba o caso 2; citar
// `NOME_SEM_CASA_MS` entre crases fora de §27 derruba o caso 1; marcar uma quarta variável
// "sem efeito até o B46" derruba o caso da exceção.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import { PISO_DO_FRAME_DE_MEMBRO, VARIAVEIS } from '../src/l0/config/index.ts';
import { MAX_ENVELOPE_BYTES } from '../src/l1/fold/constants.ts';

function repoRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'docs', 'backend-v2.md'))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error('docs/backend-v2.md não encontrado a partir do teste');
}

const spec = fs.readFileSync(path.join(repoRoot(), 'docs', 'backend-v2.md'), 'utf8');
const linhas = spec.split('\n');
const inicio27 = linhas.findIndex((l) => l.startsWith('## 27.'));
const fim27 = linhas.findIndex((l, i) => i > inicio27 && l.startsWith('## 28.'));
assert.ok(inicio27 > 0 && fim27 > inicio27, '§27 não encontrada na spec');

/** Tira o texto riscado (`~~…~~`): é histórico, não vale como citação nem como casa. */
const semRiscado = (texto: string): string => texto.replace(/~~[^~]*~~/g, '');
const NOME = /`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`/g;
const nomesEm = (texto: string): Set<string> => new Set([...semRiscado(texto).matchAll(NOME)].map((m) => m[1]!));

const secao27 = linhas.slice(inicio27, fim27).join('\n');
const foraDe27 = [...linhas.slice(0, inicio27), ...linhas.slice(fim27)].join('\n');
const casas = nomesEm(secao27);

/** As linhas da tabela principal de §27.2 — a primeira tabela depois do título. */
function linhasDa272(): Array<{ nome: string; riscada: boolean; texto: string }> {
  const i = linhas.findIndex((l) => l.startsWith('### 27.2'));
  let j = linhas.findIndex((l, k) => k > i && l.startsWith('| Variável | Default | Faixa | Efeito |'));
  assert.ok(i > 0 && j > i, 'tabela de §27.2 não encontrada');
  const saida: Array<{ nome: string; riscada: boolean; texto: string }> = [];
  for (j += 2; linhas[j]?.startsWith('|'); j++) {
    const celula = linhas[j]!.split('|')[1]!.trim();
    const m = /`([A-Z0-9_]+)`/.exec(celula);
    if (m === null) continue;
    saida.push({ nome: m[1]!, riscada: celula.startsWith('~~'), texto: linhas[j]! });
  }
  return saida;
}

describe('§27.3 — a spec e o registro de configuração se conferem nos dois sentidos', () => {
  it('1. todo nome citado fora de §27 tem casa em §27 (`X` ≡ `P2P_X`, `E_*` fora)', () => {
    const semCasa = [...nomesEm(foraDe27)]
      .filter((n) => !n.startsWith('E_'))
      .filter((n) => !casas.has(n) && !casas.has(`P2P_${n}`))
      .sort();
    assert.deepEqual(semCasa, [], `nomes sem casa em §27: ${semCasa.join(', ')}`);
  });

  it('2. cada linha viva de §27.2 com `P2P_` está no registro, e cada entrada do registro tem linha', () => {
    const tabela = linhasDa272();
    const vivas = new Set(tabela.filter((l) => !l.riscada && l.nome.startsWith('P2P_')).map((l) => l.nome));
    const registro = new Set(Object.keys(VARIAVEIS));
    const faltamNoRegistro = [...vivas].filter((n) => !registro.has(n)).sort();
    const faltamNaTabela = [...registro].filter((n) => !vivas.has(n)).sort();
    assert.deepEqual(faltamNoRegistro, [], `na tabela e não no registro: ${faltamNoRegistro.join(', ')}`);
    assert.deepEqual(faltamNaTabela, [], `no registro e não na tabela: ${faltamNaTabela.join(', ')}`);
    // As riscadas saíram de verdade: nenhuma delas pode continuar no registro.
    for (const l of tabela.filter((x) => x.riscada)) assert.ok(!registro.has(l.nome), `${l.nome} está riscada e no registro`);
  });

  it('a exceção "sem efeito até o B46" é só das três que a tabela marca assim', () => {
    const noRegistro = Object.entries(VARIAVEIS)
      .filter(([, v]) => v.semEfeitoAte === 'B46')
      .map(([n]) => n)
      .sort();
    const naTabela = linhasDa272()
      .filter((l) => !l.riscada && /sem efeito até o B46/.test(l.texto))
      .map((l) => l.nome)
      .sort();
    assert.deepEqual(noRegistro, ['P2P_BG_ROTATION_MS', 'P2P_HOST_MAX_PEERS', 'P2P_SWARM_MAX_CONNECTIONS']);
    assert.deepEqual(naTabela, noRegistro);
  });

  it('as chaves só de ambiente do registro são as de §25.5 mais o canal de build', () => {
    const soAmbiente = Object.entries(VARIAVEIS)
      .filter(([, v]) => v.soAmbiente === true)
      .map(([n]) => n)
      .sort();
    assert.deepEqual(soAmbiente, ['P2P_BOOTSTRAP', 'P2P_BUILD_CHANNEL', 'P2P_DATA_DIR', 'P2P_STUN_SERVERS']);
  });

  it('o piso de `P2P_RPC_MAX_FRAME_BYTES` é o `MAX_ENVELOPE_BYTES` de §27.1, transcrito sem divergir', () => {
    assert.equal(PISO_DO_FRAME_DE_MEMBRO, MAX_ENVELOPE_BYTES);
  });
});
