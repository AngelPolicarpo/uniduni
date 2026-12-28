/**
 * Os ensaios do app de verdade, dois de cada vez: todos, ou só os que se pedir (`npm run ensaio -- voz rede`).
 *
 * Usam o que está compilado em `core/dist`, `app/dist` e `frontend/dist`. Cada um tem a sua internet de mentira
 * (`lab/rede.mjs`), e por isso não atrapalha o vizinho; o que os dois dividem é o processador.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const JUNTOS = 2;
const existem = fs.readdirSync(AQUI).map((f) => /^ensaio-(.+)\.mjs$/.exec(f)?.[1]).filter((n) => n !== undefined).sort();
const pedidos = process.argv.slice(2);
const estranho = pedidos.find((n) => !existem.includes(n));
if (estranho !== undefined) {
  console.error(`não há ensaio "${estranho}". Há: ${existem.join(', ')}`);
  process.exit(2);
}

function roda(nome) {
  return new Promise((ok) => {
    const de = Date.now();
    const p = spawn(process.execPath, [path.join(AQUI, `ensaio-${nome}.mjs`)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let dito = '';
    p.stdout.on('data', (d) => (dito += d));
    p.stderr.on('data', (d) => (dito += d));
    p.on('close', (codigo) => {
      console.log(`\n══ ${nome}\n${dito.trim()}`);
      ok({ nome, passou: codigo === 0, s: Math.round((Date.now() - de) / 1000) });
    });
  });
}

const fila = [...(pedidos.length > 0 ? pedidos : existem)];
const feitos = [];
await Promise.all(Array.from({ length: JUNTOS }, async () => {
  for (let nome = fila.shift(); nome !== undefined; nome = fila.shift()) feitos.push(await roda(nome));
}));
console.log(`\n${feitos.map((f) => `${f.passou ? 'APROVADO ' : 'REPROVADO'} ${f.nome} (${f.s} s)`).join('\n')}`);
process.exit(feitos.every((f) => f.passou) ? 0 : 1);
