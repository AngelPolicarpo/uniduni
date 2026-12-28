// A fila de uma sala de voz: de quem é a vez de falar.
//
// Só contas: cada função recebe a fila e devolve a próxima. Quem a guarda é quem conduz a sala (`index.ts`), que
// é quem está nela há mais tempo; os outros têm a cópia mais nova, e por isso alguém pode seguir de onde ela
// parou quando ele sai.

export type ItemDaFila = { readonly keyHex: string; readonly queuedAt: number };
export type Vez = { readonly keyHex: string; readonly inicio: number; readonly endsAt: number };
export type Fila = { readonly aberta: boolean; readonly itens: readonly ItemDaFila[]; readonly vez: Vez | null };
export type AcaoDaFila = 'promote' | 'skip' | 'remove' | 'addTime' | 'open' | 'close';
export const ACOES_DA_FILA: readonly AcaoDaFila[] = ['promote', 'skip', 'remove', 'addTime', 'open', 'close'];

export const FILA_VAZIA: Fila = { aberta: true, itens: [], vez: null };
/** Uma vez nunca passa disto, por mais tempo que se acrescente. */
const VEZ_MAX_MS = 3_600_000;
const MAIS_TEMPO = { min: 30, max: 600 };
/** Quantos cabem na fila: um app modificado não a faz crescer sem fim. */
const FILA_MAX = 100;

const passa = (f: Fila, agora: number, dura: number): Fila => {
  const [prox, ...itens] = f.itens;
  return { ...f, itens, vez: prox === undefined ? null : { keyHex: prox.keyHex, inicio: agora, endsAt: agora + dura } };
};

/** Quem entra numa fila sem ninguém falando fala na hora. */
export function entra(f: Fila, quem: string, agora: number, dura: number): Fila | 'fechada' {
  if (f.vez?.keyHex === quem || f.itens.some((i) => i.keyHex === quem)) return f;
  if (!f.aberta || f.itens.length >= FILA_MAX) return 'fechada';
  const com: Fila = { ...f, itens: [...f.itens, { keyHex: quem, queuedAt: agora }] };
  return com.vez === null ? passa(com, agora, dura) : com;
}

export function sai(f: Fila, quem: string, agora: number, dura: number): Fila {
  const itens = f.itens.filter((i) => i.keyHex !== quem);
  if (f.vez?.keyHex === quem) return passa({ ...f, itens }, agora, dura);
  return itens.length === f.itens.length ? f : { ...f, itens };
}

/** A fila é de quem está na sala: quem saiu, caiu ou foi tirado sai dela, e a vez passa. */
export function sobra(f: Fila, presentes: ReadonlySet<string>, agora: number, dura: number): Fila {
  const itens = f.itens.filter((i) => presentes.has(i.keyHex));
  if (f.vez !== null && !presentes.has(f.vez.keyHex)) return passa({ ...f, itens }, agora, dura);
  return itens.length === f.itens.length ? f : { ...f, itens };
}

/** Uma vez que acaba logo já pode ter passado, no relógio de quem conduz. */
const QUASE_NO_FIM_MS = 2_000;
/** Está na fila, ou falando com tempo pela frente. */
export const esperaNela = (f: Fila, quem: string, agora: number): boolean =>
  f.itens.some((i) => i.keyHex === quem) || (f.vez?.keyHex === quem && f.vez.endsAt - agora > QUASE_NO_FIM_MS);

/** O tempo passou. */
export function anda(f: Fila, agora: number, dura: number): Fila {
  return f.vez !== null && agora >= f.vez.endsAt ? passa(f, agora, dura) : f;
}

export function modera(f: Fila, acao: AcaoDaFila, alvo: string | undefined, segundos: number | undefined, agora: number, dura: number): Fila | 'invalida' {
  switch (acao) {
    case 'skip': return f.vez === null ? f : passa(f, agora, dura);
    case 'promote': {
      if (alvo === undefined) return 'invalida';
      if (f.vez?.keyHex === alvo) return f;
      const item = f.itens.find((i) => i.keyHex === alvo);
      return item === undefined ? 'invalida' : passa({ ...f, itens: [item, ...f.itens.filter((i) => i !== item)] }, agora, dura);
    }
    case 'remove': return alvo === undefined ? 'invalida' : sai(f, alvo, agora, dura);
    case 'addTime': {
      if (segundos === undefined || !Number.isInteger(segundos) || segundos < MAIS_TEMPO.min || segundos > MAIS_TEMPO.max) return 'invalida';
      return f.vez === null ? f : { ...f, vez: { ...f.vez, endsAt: Math.min(f.vez.endsAt + segundos * 1000, f.vez.inicio + VEZ_MAX_MS) } };
    }
    case 'open': return { ...f, aberta: true };
    case 'close': return { ...f, aberta: false };
  }
}

const CHAVE = /^[0-9a-f]{64}$/;
const hora = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** A fila que veio de outro computador, ou `null` se não tem esta forma. */
export function leFila(v: any): Fila | null {
  if (typeof v !== 'object' || v === null || typeof v.aberta !== 'boolean' || !Array.isArray(v.itens) || v.itens.length > FILA_MAX) return null;
  const itens: ItemDaFila[] = [];
  for (const i of v.itens) {
    if (typeof i !== 'object' || i === null || !CHAVE.test(String(i.keyHex)) || !hora(i.queuedAt)) return null;
    itens.push({ keyHex: i.keyHex, queuedAt: i.queuedAt });
  }
  const z = v.vez;
  if (z !== null && (typeof z !== 'object' || !CHAVE.test(String(z?.keyHex)) || !hora(z.inicio) || !hora(z.endsAt) || z.endsAt - z.inicio > VEZ_MAX_MS)) return null;
  return { aberta: v.aberta, itens, vez: z === null ? null : { keyHex: z.keyHex, inicio: z.inicio, endsAt: z.endsAt } };
}
