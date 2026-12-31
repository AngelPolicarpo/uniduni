// A fila de uma sala de voz: de quem é a vez de falar.
//
// Só contas: cada função recebe a fila e devolve a próxima. Quem a guarda é quem conduz a sala (`index.ts`), que
// é quem está nela há mais tempo; os outros têm a cópia mais nova, e por isso alguém pode seguir de onde ela
// parou quando ele sai.

type Preferencia = { readonly repetir?: true };
export type ItemDaFila = Preferencia & { readonly keyHex: string; readonly queuedAt: number };
export type Vez = Preferencia & {
  readonly keyHex: string; readonly inicio: number; readonly endsAt: number;
  /** Instante no mesmo relógio de inicio e endsAt, replicado com o turno. */
  readonly pausaEm?: number;
};
export type Fila = { readonly aberta: boolean; readonly pausada?: true; readonly itens: readonly ItemDaFila[]; readonly vez: Vez | null };
export const ACOES_DA_FILA = ['promote', 'skip', 'remove', 'addTime', 'open', 'close', 'move', 'pause', 'resume'] as const;
export type AcaoDaFila = typeof ACOES_DA_FILA[number];
export const ESCOLHAS_DA_FILA = ['repeat', 'once', 'pass'] as const;
export type EscolhaDaFila = typeof ESCOLHAS_DA_FILA[number];

export const FILA_VAZIA: Fila = { aberta: true, itens: [], vez: null };
/** Uma vez nunca passa disto, por mais tempo que se acrescente. */
const VEZ_MAX_MS = 3_600_000;
const MAIS_TEMPO = { min: 30, max: 600 };
/** Quantos cabem na fila: um app modificado não a faz crescer sem fim. */
const FILA_MAX = 100;

const preferencia = (repete: boolean): Preferencia => repete ? { repetir: true } : {};

/** Uma saída ou pulo durante a pausa deixa o palco livre até a retomada. */
const passa = (f: Fila, agora: number, dura: number, voluntaria = false): Fila => {
  const itens = [...f.itens];
  // Só volta quando há outra pessoa na frente. Uma remoção ou pulo da moderação é definitivo.
  if (voluntaria && f.vez?.repetir && f.aberta && itens.length > 0 && (!f.pausada || itens.length < FILA_MAX)) {
    itens.push({ keyHex: f.vez.keyHex, queuedAt: agora, repetir: true });
  }
  const prox = f.pausada ? undefined : itens.shift();
  const vez = prox ? { keyHex: prox.keyHex, inicio: agora, endsAt: agora + dura, ...preferencia(!!prox.repetir) } : null;
  return { ...f, itens, vez };
};

/** Cada participante decide apenas sobre o próprio lugar. */
export function escolhe(f: Fila, quem: string, acao: EscolhaDaFila, agora: number, dura: number): Fila | 'invalida' {
  const minha = f.vez?.keyHex === quem ? f.vez : null;
  if (acao === 'pass') return minha ? passa(f, agora, dura, true) : 'invalida';
  const pref = preferencia(acao === 'repeat');
  if (minha) {
    const { repetir: _, ...resto } = minha;
    return { ...f, vez: { ...resto, ...pref } };
  }
  if (!f.itens.some(i => i.keyHex === quem)) return 'invalida';
  return { ...f, itens: f.itens.map(i => i.keyHex === quem ? { keyHex: quem, queuedAt: i.queuedAt, ...pref } : i) };
}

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
  f.itens.some((i) => i.keyHex === quem) || (f.vez?.keyHex === quem && (f.vez.pausaEm !== undefined || f.vez.endsAt - agora > QUASE_NO_FIM_MS));

/** O tempo passou. */
export function anda(f: Fila, agora: number, dura: number): Fila {
  return f.vez !== null && f.vez.pausaEm === undefined && agora >= f.vez.endsAt ? passa(f, agora, dura, true) : f;
}

export function modera(f: Fila, acao: AcaoDaFila, alvo: string | undefined, segundos: number | undefined, agora: number, dura: number, posicao?: number): Fila | 'invalida' {
  if (alvo && (acao === 'skip' || acao === 'addTime') && f.vez?.keyHex !== alvo) return 'invalida';
  switch (acao) {
    case 'pause': {
      if (f.pausada) return f;
      const vez = f.vez;
      if (alvo && vez?.keyHex !== alvo) return 'invalida';
      // O prazo já encerrado não pode voltar a valer por causa de um clique atrasado.
      if (vez && agora >= vez.endsAt) return 'invalida';
      return { ...f, pausada: true, vez: vez && { ...vez, pausaEm: Math.max(vez.inicio, agora) } };
    }
    case 'resume': {
      if (!f.pausada) return f;
      const { pausada: _, ...ativa } = f;
      if (!ativa.vez) return passa(ativa, agora, dura);
      const { pausaEm, ...vez } = ativa.vez;
      // Deslocar os dois extremos preserva a fração do aro e o limite de duração.
      const intervalo = pausaEm === undefined ? 0 : Math.max(0, agora - pausaEm);
      return { ...ativa, vez: { ...vez, inicio: vez.inicio + intervalo, endsAt: vez.endsAt + intervalo } };
    }
    case 'move': {
      const original = f.itens.findIndex(i => i.keyHex === alvo);
      if (original < 0 || posicao === undefined || !Number.isInteger(posicao) || posicao < 0 || posicao >= f.itens.length) return 'invalida';
      const itens = [...f.itens];
      itens.splice(posicao, 0, itens.splice(original, 1)[0]!);
      return { ...f, itens };
    }
    case 'skip': return f.vez === null ? f : passa(f, agora, dura);
    case 'promote': {
      if (alvo === undefined || f.pausada) return 'invalida';
      if (f.vez?.keyHex === alvo) return f;
      const item = f.itens.find((i) => i.keyHex === alvo);
      return item === undefined ? 'invalida' : passa({ ...f, itens: [item, ...f.itens.filter((i) => i !== item)] }, agora, dura);
    }
    case 'remove': return alvo === undefined || alvo === f.vez?.keyHex ? 'invalida' : sai(f, alvo, agora, dura);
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
  const ids = new Set<string>();
  for (const i of v.itens) {
    if (typeof i !== 'object' || i === null || typeof i.keyHex !== 'string' || !CHAVE.test(i.keyHex) || ids.has(i.keyHex) || !hora(i.queuedAt)) return null;
    ids.add(i.keyHex);
    itens.push({ keyHex: i.keyHex, queuedAt: i.queuedAt, ...preferencia(i.repetir === true) });
  }
  const z = v.vez;
  if (z !== null && (typeof z !== 'object' || typeof z.keyHex !== 'string' || !CHAVE.test(z.keyHex) || ids.has(z.keyHex) ||
      !hora(z.inicio) || !hora(z.endsAt) || z.endsAt <= z.inicio || z.endsAt - z.inicio > VEZ_MAX_MS)) return null;
  if (z?.pausaEm !== undefined && (v.pausada !== true || !hora(z.pausaEm) || z.pausaEm < z.inicio || z.pausaEm >= z.endsAt)) return null;
  if (z === null && itens.length && v.pausada !== true) return null;
  const vez = z === null ? null : {
    keyHex: z.keyHex, inicio: z.inicio, endsAt: z.endsAt, ...preferencia(z.repetir === true),
    ...(z.pausaEm === undefined ? {} : { pausaEm: z.pausaEm }),
  };
  return { aberta: v.aberta, ...(v.pausada === true ? { pausada: true } : {}), itens, vez };
}
