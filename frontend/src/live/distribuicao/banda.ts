/** Valores em kbps. Uma conta não concede a outra o uso da sua conexão. */
export interface PreferenciasDeVideo {
  colaborar: "nunca" | "assistindo" | "chamada";
  prioridade: "preservar" | "equilibrar" | "qualidade";
  envio: number | null;
  repasse: number | null;
}

const limite = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;

export function preferenciasDeVideo(p?: Partial<PreferenciasDeVideo>): PreferenciasDeVideo {
  const { colaborar = "assistindo" } = p ?? {};
  return {
    colaborar: colaborar === "assistindo" || colaborar === "chamada" ? colaborar : "nunca",
    prioridade: p?.prioridade === "preservar" || p?.prioridade === "qualidade" ? p.prioridade : "equilibrar",
    envio: limite(p?.envio),
    repasse: limite(p?.repasse),
  };
}

const PERFIS = {
  preservar: { inicial: 3000, maximo: 5000, repasse: 1500 },
  equilibrar: { inicial: 6000, maximo: 10000, repasse: 3000 },
  qualidade: { inicial: 9000, maximo: 20000, repasse: 5500 },
};

export interface Medicao {
  kbps: number;
  voz: number;
  tela?: number;
  perda: number;
  rtt: number;
  fila: number;
}

export class Banda {
  #alvo = 0;
  #preferencia = "";
  #boas = 0;
  #base = new Map<string, number>();
  #voz = 0;
  kbps = 0;
  congestionada = false;

  /** A estimativa de capacidade de cada par pode descrever o MESMO acesso doméstico.
   * Somamos bytes enviados, nunca estimativas de capacidade. Uma rota ruim fica a cargo
   * do WebRTC e do perfil individual. Recuamos juntos quando várias pioram ao mesmo tempo. */
  medir(amostras: ReadonlyMap<string, Medicao>, p: PreferenciasDeVideo): void {
    let ruins = 0, voz = 0, enviados = 0;
    for (const k of this.#base.keys()) if (!amostras.has(k)) this.#base.delete(k);
    for (const [k, a] of amostras) {
      const base = Math.min(this.#base.get(k) ?? Infinity, a.rtt || Infinity);
      this.#base.set(k, base);
      if (a.perda > 0.03 || a.rtt > base + 100 || a.fila > 65000) ruins++;
      enviados += a.kbps;
      voz += a.voz;
    }
    this.kbps = Math.round(enviados);
    this.#voz = Math.max(voz, this.#voz * 0.85);
    const agora = this.teto(p);
    this.congestionada = ruins > 0 && ruins * 2 >= amostras.size;
    if (this.congestionada) {
      this.#boas = 0;
      this.#alvo = Math.max(300, Math.floor(agora * 0.72));
    } else if (++this.#boas >= 5) {
      this.#boas = 0;
      // Não subir o teto ocioso só porque passaram cinco segundos.
      if (enviados >= agora * 0.6 || agora < PERFIS[p.prioridade].inicial) {
        this.#alvo = Math.min(this.#maximo(p), Math.round(agora * 1.10 + 100));
      }
    }
  }

  #maximo(p: PreferenciasDeVideo): number {
    return p.envio === null ? PERFIS[p.prioridade].maximo : p.envio * 1000;
  }

  teto(p: PreferenciasDeVideo): number {
    const atual = p.prioridade + String(p.envio);
    if (this.#preferencia !== atual) {
      this.#preferencia = atual;
      this.#alvo = this.#boas = 0;
    }
    return Math.min(this.#maximo(p), this.#alvo || (p.envio === null ? PERFIS[p.prioridade].inicial : p.envio * 1000));
  }

  dividir(p: PreferenciasDeVideo, pares: number, camera: boolean, tela: boolean, som: number, musica: boolean) {
    const total = this.teto(p);
    // Margem para cabeçalhos, áudio em curso e picos ao retomar o microfone.
    const reserva = Math.max(pares * (musica ? 96 : 48) + som * 64, this.#voz);
    const video = Math.max(0, Math.floor(total * 0.88 - reserva));
    const cameras = camera ? Math.min(4000, tela ? Math.floor(video * 0.25) : video) : 0;
    const livre = video - cameras;
    // Quem já apresenta nunca acumula trabalho de retransmissão.
    const repasse = tela || musica || this.congestionada || p.colaborar === "nunca" ? 0
      : Math.min(livre, p.repasse === null ? PERFIS[p.prioridade].repasse : p.repasse * 1000);
    return { cameras, tela: livre, repasse };
  }
}

/** Divisão max-min. Uma miniatura deixa o excedente para quem abriu a tela inteira. */
export function repartir(tetos: ReadonlyMap<string, number>, total: number): Map<string, number> {
  const saida = new Map<string, number>();
  let n = tetos.size;
  for (const [id, max] of [...tetos].sort((a, b) => a[1] - b[1])) {
    const quota = Math.max(0, Math.min(max, Math.floor(total / n--)));
    saida.set(id, quota);
    total -= quota;
  }
  return saida;
}

/** A cota vale por remetente. Não se reduz a captura compartilhada para todos. */
export function perfilDeVideo(kbps: number, altura: number) {
  const [alvo, fps] = kbps < 160 ? [270, 4] : kbps < 400 ? [360, 10] : kbps < 800 ? [540, 15] : kbps < 1500 ? [720, 30] : [2160, 60];
  return {
    maxBitrate: Math.max(1, Math.floor(kbps * 1000)),
    maxFramerate: fps,
    scaleResolutionDownBy: Math.max(1, altura / alvo),
  };
}

/** Controle de rajadas compartilhado por todas as cópias de uma transmissão.
 * Usa os bytes reais, incluindo cabeçalhos da aplicação. */
export class Credito {
  #livre = 0;
  #em: number | null = null;

  cabe(bytes: number, kbps: number, agora: number, completo = false): boolean {
    if (kbps <= 0) return false;
    const max = Math.max(32_768, kbps * 1000 / 8 * 0.5);
    this.#livre = this.#em === null ? max : Math.min(max, this.#livre + (agora - this.#em) * kbps / 8);
    this.#em = agora;
    // Um quadro completo pode usar até um segundo de crédito. O saldo
    // negativo é descontado dos próximos quadros, sem estourar a média.
    if (this.#livre < bytes && !(completo && this.#livre >= max * 0.9 && bytes <= 2 * max)) return false;
    this.#livre -= bytes;
    return true;
  }
}
