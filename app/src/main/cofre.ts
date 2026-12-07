/**
 * O cofre do lado do main (§3.2 L-2, ADR A13(5)(6)): a escolha do backend de secret store
 * desta máquina e as três respostas da IPC-M que o `IpcKeystoreOracle` do núcleo pede.
 *
 * Mora fora de `index.ts` pelo mesmo motivo de `ambienteDoNucleo.ts`: o `smoke:cofre` (B22)
 * sobe o `utilityProcess` real e precisa responder ao núcleo com ESTE código, num chaveiro de
 * verdade que aparece e some entre boots. Dentro de `index.ts` nada daqui era alcançável sem
 * abrir o app inteiro, e a migração entre modos ficou sem medida desde a emenda de 2026-09-05.
 */
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

// --- SafeStorage probe A13(5)(6) — antes do lock composto de §10.8 -------------------
//
// **O switch viaja no `argv` do relaunch, e não no `appendSwitch` do processo corrente.**
// A13(6) mede que `--password-store` só tem efeito antes de `app.whenReady()`; a versão
// anterior chamava `appendSwitch` DEPOIS do ready (de dentro de `spawnUtility`) e relançava
// com `process.argv.slice(1)`, que é o argv **original** — o switch anexado não ia junto e
// nenhum boot jamais rodou com backend forçado. Passando-o no argv, ele está presente desde
// o `main()` do processo novo, que é antes do ready por construção; `appendSwitch` fica
// junto porque a ADR o nomeia e ele é inofensivo.
//
// A ordem exigida por A13(6) continua valendo, e é por isso que a decisão roda no topo do
// `whenReady`, **antes** de `spawnUtility()`: o `utilityProcess` é quem toma o lock de
// §10.8, e um relaunch depois disso encontraria o próprio lock.
const CANDIDATES = ['gnome-libsecret', 'kwallet6', 'kwallet5'] as const;

function arquivoProbe(): string {
  return path.join(app.getPath('userData'), 'keystore-backend-probe');
}

/** O backend APROVADO, persistido para ser reusado sem repetir o probe (A13 6). */
function arquivoBackendAprovado(): string {
  return path.join(app.getPath('userData'), 'keystore-backend');
}

/** Estado do probe entre relaunches: quem já foi tentado e quando a lista se esgotou. */
type EstadoProbe = { tentados: string[]; esgotadoEm?: number };

function lerEstadoProbe(): EstadoProbe {
  try {
    const raw = fs.readFileSync(arquivoProbe(), 'utf8').trim();
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    // Formato antigo: só o array de tentados.
    if (Array.isArray(v)) return { tentados: v.filter((x): x is string => typeof x === 'string') };
    const o = v as EstadoProbe | null;
    if (o !== null && Array.isArray(o.tentados)) return o;
  } catch {}
  return { tentados: [] };
}

function gravar(caminho: string, conteudo: string): void {
  fs.mkdirSync(path.dirname(caminho), { recursive: true });
  fs.writeFileSync(caminho, conteudo, 'utf8');
}

function lerTexto(caminho: string): string | null {
  try {
    const t = fs.readFileSync(caminho, 'utf8').trim();
    return t.length > 0 ? t : null;
  } catch {
    return null;
  }
}

/**
 * De quanto em quanto tempo vale repetir o probe depois de ele se esgotar.
 *
 * Nem "nunca mais" nem "a cada boot": esgotar e desligar para sempre é o defeito da versão
 * anterior (instalar o chaveiro depois não mudava nada); repetir sempre custaria três
 * relaunches em toda abertura numa máquina headless. Um dia é o meio-termo — e o caso comum
 * de "instalei o chaveiro" nem chega aqui, porque `isEncryptionAvailable()` responde `true`
 * e a função retorna antes.
 */
const REPETIR_PROBE_APOS_MS = 24 * 60 * 60 * 1000;

/** Relança preservando o argv (§3.5(4): o deep link não se perde) com o switch pedido. */
function relancarCom(backend: string): void {
  const argv = process.argv.slice(1).filter((a) => !a.startsWith('--password-store'));
  app.commandLine.appendSwitch('password-store', backend);
  app.relaunch({ args: [...argv, `--password-store=${backend}`] });
  app.exit(0);
}

/**
 * A13(5)(6) — decide o backend de secret store desta máquina. Devolve `true` quando
 * relançou (o processo corrente deve encerrar sem subir mais nada).
 */
export function resolverBackendDeSenha(): boolean {
  if (process.platform !== 'linux') return false;

  const forcado = app.commandLine.hasSwitch('password-store');
  let disponivel = false;
  try {
    disponivel = safeStorage.isEncryptionAvailable();
  } catch {}

  if (disponivel) {
    // Deu certo. Se foi um candidato forçado, **persiste o aprovado** e limpa a lista de
    // tentados: é isso que A13(6) chama de "reusado no boot seguinte, sem repetir o probe".
    if (forcado) {
      const backend = app.commandLine.getSwitchValue('password-store');
      if (backend) {
        gravar(arquivoBackendAprovado(), backend);
        try { fs.rmSync(arquivoProbe(), { force: true }); } catch {}
        console.log(`[main] keystore: backend ${backend} aprovado e persistido`);
      }
    }
    return false;
  }

  // Sem cifra disponível. Se já há um backend aprovado de outro boot, aplica-o (uma vez).
  if (!forcado) {
    const aprovado = lerTexto(arquivoBackendAprovado());
    if (aprovado !== null && (CANDIDATES as readonly string[]).includes(aprovado)) {
      console.log(`[main] keystore: reaplicando backend aprovado ${aprovado}`);
      relancarCom(aprovado);
      return true;
    }
  }

  const estado = lerEstadoProbe();
  if (estado.esgotadoEm !== undefined && Date.now() - estado.esgotadoEm < REPETIR_PROBE_APOS_MS) {
    return false;
  }

  // Autodetecção caiu em `basic_text` (G10 §3.1.1 caso A: WSL2, headless, SSH, contêiner):
  // é a hipótese do probe. Com um candidato já forçado, seguimos para o próximo.
  if (!forcado) {
    let backend = 'basic_text';
    try { backend = safeStorage.getSelectedStorageBackend(); } catch {}
    if (backend !== 'basic_text') return false;
  }

  const tentados = [...estado.tentados];
  const atual = forcado ? app.commandLine.getSwitchValue('password-store') : '';
  if (atual && !tentados.includes(atual)) tentados.push(atual);
  const proximo = CANDIDATES.find((c) => !tentados.includes(c));
  if (proximo !== undefined) {
    tentados.push(proximo);
    gravar(arquivoProbe(), JSON.stringify({ tentados } satisfies EstadoProbe));
    console.log(`[main] keystore: tentando backend ${proximo}`);
    relancarCom(proximo);
    return true;
  }

  // Esgotou candidatos — degradado de verdade (A13 5). O núcleo recusará criar identidade
  // sem o aceite de L-2. A marca de esgotamento é datada: o probe volta a valer amanhã, em
  // vez de ficar desligado para sempre depois de três relaunches.
  //
  // O backend aprovado sai junto: se ele ainda funcionasse, não teríamos chegado aqui. Uma
  // aprovação obsoleta (o chaveiro foi desinstalado) custaria um relaunch inútil em TODA
  // abertura, porque é ela que o boot normal aplica antes de olhar o esgotamento.
  try { fs.rmSync(arquivoBackendAprovado(), { force: true }); } catch {}
  gravar(arquivoProbe(), JSON.stringify({ tentados: [], esgotadoEm: Date.now() } satisfies EstadoProbe));
  console.warn('[main] keystore: candidatos esgotados — modo degradado (L-2)');
  return false;
}

/** A parte de `safeStorage` que o oráculo usa — o parâmetro existe para o smoke trocar. */
export type CofreDoSistema = Pick<
  typeof safeStorage,
  'encryptString' | 'decryptString' | 'isEncryptionAvailable' | 'getSelectedStorageBackend'
>;

/**
 * Protocolo do `IpcKeystoreOracle` (§3.2/A13): pedidos `{q, id}`, respostas `{a, id}`.
 * Devolve `false` quando a mensagem não é do cofre, para o main seguir com as outras.
 *
 * `available` é `isEncryptionAvailable()`, **nunca** o nome do backend (L-2): no Linux o
 * nome pode ser `gnome_libsecret` com o chaveiro fora do ar, e cifrar falha.
 */
export function responderCofre(
  msg: { q?: string; id?: number; dataKeyB64?: string; wrappedB64?: string },
  responder: (resposta: Record<string, unknown>) => void,
  cofre: CofreDoSistema = safeStorage,
): boolean {
  if (msg.id === undefined) return false;
  if (msg.q === 'wrapDataKey' && msg.dataKeyB64 !== undefined) {
    try {
      const wrapped = cofre.encryptString(msg.dataKeyB64);
      responder({ a: 'wrapDataKey', id: msg.id, wrappedB64: wrapped.toString('base64') });
    } catch (err) {
      responder({ a: 'error', id: msg.id, code: 'E_KEYSTORE', message: (err as Error).message });
    }
    return true;
  }
  if (msg.q === 'unwrapDataKey' && msg.wrappedB64 !== undefined) {
    try {
      const plain = cofre.decryptString(Buffer.from(msg.wrappedB64, 'base64'));
      responder({ a: 'unwrapDataKey', id: msg.id, dataKeyB64: plain });
    } catch (err) {
      responder({ a: 'error', id: msg.id, code: 'E_KEYSTORE', message: (err as Error).message });
    }
    return true;
  }
  if (msg.q === 'keystoreInfo') {
    let backend = 'unknown';
    try { backend = cofre.getSelectedStorageBackend(); } catch {}
    responder({ a: 'keystoreInfo', id: msg.id, available: cofre.isEncryptionAvailable(), backend });
    return true;
  }
  return false;
}
