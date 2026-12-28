// O que se diz sem guardar, quanto vale e quanto cada pessoa pode falar.

export type Classe = {
  /** Como viaja. */
  readonly n: number;
  /** Quanto vale sem ser renovado. */
  readonly validade: number;
  /** Para uma pessoa só: não fica guardado nem é renovado. */
  readonly dirigida?: true;
  /** O maior corpo. */
  readonly bytes: number;
  /** O menor intervalo entre dois da mesma pessoa. O que muda antes disso vai no próximo. */
  readonly cada: number;
  /** De quantos seguidos se tolera que passem do intervalo. */
  readonly rajada: number;
};

export const CLASSES = {
  /** Ligado, ausente ou ocupado. Quem está invisível não diz nada. */
  presenca: { n: 1, validade: 90_000, bytes: 64, cada: 2_000, rajada: 6 },
  digitando: { n: 2, validade: 6_000, bytes: 128, cada: 1_500, rajada: 6 },
  /** Em que sala de voz a pessoa está, e como. */
  sala: { n: 3, validade: 20_000, bytes: 4_096, cada: 100, rajada: 40 },
  /** A fila de uma sala, dita por quem a conduz. */
  fila: { n: 4, validade: 30_000, bytes: 16_384, cada: 200, rajada: 30 },
  /** Uma ligação de voz ou de tela sendo combinada entre dois. */
  sinal: { n: 5, validade: 30_000, dirigida: true, bytes: 65_536, cada: 25, rajada: 600 },
  /** Um pedido a quem conduz a sala ou a quem está nela. */
  pedido: { n: 6, validade: 30_000, dirigida: true, bytes: 1_024, cada: 100, rajada: 60 },
  /** Começou ou parou de falar: só a quem está na mesma sala. */
  falando: { n: 7, validade: 8_000, dirigida: true, bytes: 16, cada: 100, rajada: 60 },
  /** Leva as chamadas dos outros mesmo fora da sala, quando duas pessoas não se alcançam. */
  ajuda: { n: 8, validade: 90_000, bytes: 16, cada: 2_000, rajada: 6 },
  /** Procura arquivos que ninguém dos que estão ligados a ela tem. */
  procura: { n: 9, validade: 30_000, bytes: 640, cada: 1_000, rajada: 6 },
} as const satisfies Record<string, Classe>;

export type NomeDeClasse = keyof typeof CLASSES;
export type Guardada = 'presenca' | 'digitando' | 'sala' | 'fila' | 'ajuda' | 'procura';
export type Dirigida = Exclude<NomeDeClasse, Guardada>;

const POR_NUMERO = new Map<number, NomeDeClasse>((Object.keys(CLASSES) as NomeDeClasse[]).map((k) => [CLASSES[k].n, k]));
export const classeDe = (n: number): NomeDeClasse | null => POR_NUMERO.get(n) ?? null;
