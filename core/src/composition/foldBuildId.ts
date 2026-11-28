// §10.6 — o snapshot do `DecisionState` carrega o **hash do binário do `fold`**
// (`ds_snapshot.fold_build_id`, §10.3) e é descartado quando o hash não bate, para que uma
// mudança na função de interpretação nunca herde estado interpretado pela versão anterior.
// O mesmo vale para `dm_ds_snapshot` (§31), que usa este valor.
//
// "O binário do `fold`" é lido aqui como **todo o L1 compilado** (`fold`, `opCodec`,
// `permissions`, `idgen`, `errors`, `projector` e os três módulos de DM): é ali que mora a
// interpretação e a forma do snapshot, e qualquer um deles pode mudar o que um mesmo log
// significa. A fronteira é conservadora de propósito — invalidar um snapshot à toa custa uma
// reprojeção no boot; herdar um snapshot de outra interpretação faz duas réplicas decidirem
// diferente sobre o mesmo log.
//
// Até 2026-11-28 o shell passava a constante `'comunidade-app'` (ou `P2P_BUILD_ID`), que não
// muda entre versões: nenhum snapshot era descartado numa atualização.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Só o código executável entra: mapas de fonte (`.js.map`) e declarações não mudam a interpretação. */
function entra(nome: string): boolean {
  return nome.endsWith('.js');
}

/**
 * `readdirSync` + `statSync`, sem `withFileTypes`: no pacote o L1 mora dentro do `app.asar`, e
 * estas duas são as chamadas que o `fs` do Electron atende ali em qualquer processo.
 */
function listar(raiz: string, rel = ''): string[] {
  const saida: string[] = [];
  for (const nome of fs.readdirSync(path.join(raiz, rel))) {
    const r = rel === '' ? nome : `${rel}/${nome}`;
    const st = fs.statSync(path.join(raiz, r));
    if (st.isDirectory()) saida.push(...listar(raiz, r));
    else if (st.isFile() && entra(nome)) saida.push(r);
  }
  return saida;
}

/**
 * Hash (SHA-256, 16 hex) do L1 compilado em `raizL1`. Determinístico: ordena os caminhos
 * relativos e inclui cada caminho no hash junto do conteúdo, então mover, criar ou alterar
 * um arquivo muda o resultado.
 */
export function calcularFoldBuildId(raizL1: string = fileURLToPath(new URL('../l1/', import.meta.url))): string {
  const arquivos = listar(raizL1).sort();
  if (arquivos.length === 0) {
    throw Object.assign(new Error(`nenhum módulo L1 compilado em ${raizL1}`), { code: 'E_BOOT' });
  }
  const h = createHash('sha256');
  for (const rel of arquivos) {
    h.update(rel);
    h.update('\0');
    h.update(fs.readFileSync(path.join(raizL1, rel)));
    h.update('\0');
  }
  return `fold-${h.digest('hex').slice(0, 16)}`;
}
