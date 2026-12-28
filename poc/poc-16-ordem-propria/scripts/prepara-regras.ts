// Copia as regras REAIS do núcleo (`core/src/l1`) para `.regras/` e aplica as emendas que a
// comunidade sem host exige. Cada emenda é um trecho exato: se o núcleo mudar e o trecho não
// casar uma única vez, a cópia falha em vez de medir outra coisa.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const nucleo = join(raiz, '..', '..', 'core');
const destino = join(raiz, '.regras');

type Emenda = { readonly nome: string; readonly arquivo: string; readonly de: string; readonly para: string };

export const EMENDAS: readonly Emenda[] = [
  {
    nome: 'E1 — sem assinatura do host: não há host. O autor já assina o envelope (estágio 4)',
    arquivo: 'fold/index.ts',
    de: `  const digestHost = hostRecordSigningHash(hr.envelope, hr.hostTs, hr.flags);
  if (!verifySignature(hr.hostSig, digestHost, prev.communityKey)) {
    return ignorado('E_BAD_HOST_SIGNATURE', null, null);
  }
`,
    para: '',
  },
  {
    nome: 'E2 — R-2 não recusa: mensagem escrita sem rede chega com a hora em que foi escrita',
    arquivo: 'fold/index.ts',
    de: "  if (Math.abs(op.ts - hostTs) > CLOCK_ACCEPT_MS) return recusa('E_CLOCK_UNREASONABLE', undefined, true);\n",
    para: '',
  },
  {
    nome: 'E3 — só desempenho: o mapa de mensagens pode ser um que se copia barato (src/mapa.ts)',
    arquivo: 'fold/state.ts',
    de: '      this.#s[name] = new Map(origem) as DecisionState[T];\n',
    para: '      this.#s[name] = (origem instanceof MapaPersistente ? origem.copia() : new Map(origem)) as DecisionState[T];\n',
  },
];

rmSync(destino, { recursive: true, force: true });
mkdirSync(join(destino, 'types'), { recursive: true });
for (const m of ['opCodec', 'idgen', 'permissions', 'errors', 'fold']) {
  cpSync(join(nucleo, 'src/l1', m), join(destino, 'l1', m), { recursive: true });
}
cpSync(join(nucleo, 'types/vendor.d.ts'), join(destino, 'types/vendor.d.ts'));
for (const e of EMENDAS) {
  const p = join(destino, 'l1', e.arquivo);
  const antes = readFileSync(p, 'utf8');
  if (antes.split(e.de).length !== 2) throw new Error(`emenda não casa uma única vez: ${e.nome}`);
  writeFileSync(p, antes.replace(e.de, () => e.para));
}
const estado = join(destino, 'l1/fold/state.ts');
writeFileSync(estado, `import { MapaPersistente } from '../../../src/mapa.ts';\n${readFileSync(estado, 'utf8')}`);
console.log(`regras copiadas do núcleo, com ${EMENDAS.length} emendas:`);
for (const e of EMENDAS) console.log(`  ${e.nome}`);
