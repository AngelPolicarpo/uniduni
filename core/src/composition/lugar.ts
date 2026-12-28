// Esta pasta é a mesma em que o app gravou da última vez, ou uma cópia dela?
//
// Quem troca de disco, ou volta de uma cópia de segurança, abre uma versão que pode ter parado antes do que os outros já
// receberam. Escrever por cima disso partiria o registro em dois. Numa comunidade dá para começar outro, de mensagens
// (`l2/consenso/proprio.ts`) e de anexos. Numa conversa direta o registro é um só para sempre: antes de escrever, ela espera
// ouvir até onde ele foi, como quem restaurou o backup (§31.13).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Entre gravar o arquivo e o sistema anotar a hora dele. */
const FOLGA_MS = 5_000;

/** `lugar`: um nome sorteado. O resto não se copia: o número que o sistema dá ao arquivo, e a hora em que ele nasceu. */
type Marca = { readonly lugar: string; readonly arquivo: string; readonly nasceu: number };

async function daqui(caminho: string): Promise<string | null> {
  const { lugar, arquivo, nasceu } = JSON.parse(await fs.readFile(caminho, 'utf8')) as Partial<Marca>;
  const { ino, mtimeMs, birthtimeMs } = await fs.stat(caminho, { bigint: true });
  const mesmo = arquivo === String(ino) && Math.abs(Math.max(Number(mtimeMs), Number(birthtimeMs)) - Number(nasceu)) <= FOLGA_MS;
  return mesmo && typeof lugar === 'string' && lugar !== '' ? lugar : null;
}
async function marca(caminho: string): Promise<string> {
  // Por cima do que já existe, a hora de nascer seria a dele.
  await fs.rm(caminho, { force: true });
  const f = await fs.open(caminho, 'w');
  try {
    const { ino } = await f.stat({ bigint: true });
    const lugar = crypto.randomBytes(8).toString('hex');
    await f.writeFile(`${JSON.stringify({ lugar, arquivo: String(ino), nasceu: Date.now() } satisfies Marca)}\n`);
    return lugar;
  } finally { await f.close(); }
}

/**
 * O nome deste lugar. Se a pasta é uma cópia, chama `copia`, e só depois disso o lugar passa a ser outro. Antes de qualquer
 * registro abrir. Sem a marca, numa pasta que já tem registros, não dá para saber: vale como cópia.
 */
export async function confereOLugar(dir: string, copia: () => void): Promise<string> {
  const caminho = path.join(dir, 'lugar.json');
  const lugar = await daqui(caminho).catch(() => null);
  if (lugar !== null) return lugar;
  if (await fs.access(path.join(dir, 'cores')).then(() => true, () => false)) copia();
  await fs.mkdir(dir, { recursive: true });
  return marca(caminho);
}
