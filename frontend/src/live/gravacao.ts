/**
 * A gravação local da sala (§17.2): o que este computador ouve e o próprio microfone, somados num arquivo
 * só. Ela não sai daqui, e ninguém é avisado: é uma escolha de quem grava, e só essa pessoa a vê.
 */

export interface GravadorDeCanal {
  /**
   * Liga a captura sobre o que `fluxos` devolver, e volta a perguntar a cada fatia: gente entra,
   * cai e volta, e o microfone troca no meio da gravação. Chamar de novo reinicia limpo.
   */
  iniciar(fluxos: () => readonly MediaStream[]): void;
  /** Para e devolve o arquivo; `null` se nada foi gravado (sem trilhas, sem dados). */
  parar(): Promise<Blob | null>;
  /**
   * O fim de vida, e não uma pausa: fecha o `AudioContext`, que é recurso do processo e que o navegador
   * limita por documento.
   */
  encerrar(): Promise<void>;
  readonly gravando: boolean;
}

/** MediaRecorder precisa existir; fora do Electron (teste) ele pode não existir. */
export function gravacaoSuportada(): boolean {
  return typeof MediaRecorder !== "undefined" && typeof globalThis.AudioContext === "function";
}

export function criarGravadorDeCanal(): GravadorDeCanal | null {
  if (!gravacaoSuportada()) return null;
  const ctx = new AudioContext();
  // Gravar de um contexto suspenso é gravar silêncio.
  void ctx.resume().catch(() => undefined);
  const destino = ctx.createMediaStreamDestination();
  const fontes = new Map<MediaStreamTrack, MediaStreamAudioSourceNode>();
  let recorder: MediaRecorder | null = null;
  const partes: Blob[] = [];

  function acertarFontes(streams: readonly MediaStream[]) {
    const agora = new Map<MediaStreamTrack, MediaStream>();
    for (const stream of streams) for (const trilha of stream.getAudioTracks().slice(0, 1)) agora.set(trilha, stream);
    for (const [trilha, fonte] of fontes) {
      if (agora.has(trilha)) continue;
      fonte.disconnect();
      fontes.delete(trilha);
    }
    for (const [trilha, stream] of agora) {
      if (fontes.has(trilha)) continue;
      const fonte = ctx.createMediaStreamSource(stream);
      fonte.connect(destino);
      fontes.set(trilha, fonte);
    }
  }

  return {
    get gravando() {
      return recorder?.state === "recording";
    },

    iniciar(fluxos) {
      recorder?.stop();
      partes.length = 0;
      acertarFontes(fluxos());
      if (fontes.size === 0) return;
      const novo = new MediaRecorder(destino.stream);
      recorder = novo;
      novo.ondataavailable = (ev) => {
        if (ev.data.size > 0) partes.push(ev.data);
        if (novo.state === "recording") acertarFontes(fluxos());
      };
      // Fatia curta: parar devolve rápido, nada se perde, e quem chega entra em meio segundo.
      novo.start(500);
    },

    parar() {
      return new Promise((resolve) => {
        const r = recorder;
        if (r === null || r.state !== "recording") {
          resolve(null);
          return;
        }
        r.onstop = () => resolve(new Blob(partes, { type: r.mimeType || "audio/webm" }));
        r.stop();
      });
    },

    async encerrar() {
      if (recorder?.state === "recording") {
        // `stop()` sem esperar o `onstop` perderia a última fatia; quem chama isto costuma
        // querer o arquivo (fim de chamada com gravação em curso).
        await this.parar().catch(() => null);
      }
      recorder = null;
      acertarFontes([]);
      partes.length = 0;
      await ctx.close().catch(() => undefined);
    },
  };
}

/* ─── O gravador do processo ─────────────────────────────────────── */

/**
 * O gravador não mora no React: o botão dele está na grade, que desmonta quando a chamada é recolhida
 * (§9, 2.3.1), e a gravação continua.
 */
let gravador: GravadorDeCanal | null = null;

export function gravacaoEmCurso(): boolean {
  return gravador?.gravando === true;
}

/** Liga a gravação sobre o que `fluxos` for devolvendo. `false` quando não há o que gravar. */
export function iniciarGravacao(fluxos: () => readonly MediaStream[]): boolean {
  if (fluxos().length === 0) return false;
  gravador ??= criarGravadorDeCanal();
  gravador?.iniciar(fluxos);
  return gravacaoEmCurso();
}

/** Para e devolve o arquivo, fechando o contexto: a próxima gravação nasce limpa. */
export async function pararGravacao(): Promise<Blob | null> {
  const g = gravador;
  if (g === null) return null;
  const blob = await g.parar().catch(() => null);
  gravador = null;
  await g.encerrar().catch(() => undefined);
  return blob;
}

/**
 * Fim de chamada: não há canal a gravar. O arquivo do que já foi capturado é perdido de
 * propósito — salvar sozinho um download que ninguém pediu seria surpresa, e a gravação é
 * do CANAL: sem chamada ela não continua.
 */
export function descartarGravacao(): void {
  const g = gravador;
  gravador = null;
  void g?.encerrar().catch(() => undefined);
}
