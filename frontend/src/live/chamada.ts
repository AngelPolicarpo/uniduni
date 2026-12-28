/**
 * O que as duas chamadas do aplicativo, a de uma sala e a de uma conversa, usam deste computador: o
 * microfone, a câmera, a saída de som, e as escolhas de §10 (3.1), que valem com a chamada em curso.
 *
 * O que cada chamada é, e com quem se liga, está em `vozDaSala.ts` e em `dmVoz.ts`.
 */
import { motivoDoErroDeCamera, type CameraDaChamada } from "./camera";
import { aoMudarDispositivos, capturarEscolhido, ligadoAgora, tocarNaSaida, vigiarDispositivos } from "./dispositivos";
import { obterContainerDeAudio } from "./sons";
import { motivoDoErroDeMicrofone, type FabricaDeMidia, type MalhaDeVoz } from "./voz";
import { cliente, type CaminhosDto } from "../ipc/api";
import { useSettingsStore } from "../store/settingsStore";
import { useToastStore } from "../store/toastStore";

export const MIDIA: FabricaDeMidia = {
  capturar: () => {
    // Tirar o eco, tirar o ruído e nivelar o volume são uma escolha só. Quem canta com música a desliga: nivelar
    // abaixaria a voz no meio dela.
    const { microphoneId, processamentoVoz: limpa } = useSettingsStore.getState();
    const jeito = { echoCancellation: limpa, noiseSuppression: limpa, autoGainControl: limpa };
    return capturarEscolhido(microphoneId, (qual) => navigator.mediaDevices.getUserMedia({ audio: { ...qual, ...jeito } }));
  },
  conexao: (config) => new RTCPeerConnection(config),
};

export function capturarCamera(): Promise<MediaStream> {
  return capturarEscolhido(useSettingsStore.getState().cameraId, (video) => navigator.mediaDevices.getUserMedia({ video }));
}

/**
 * A voz de cada pessoa. Um `<audio>` por pessoa, fora da árvore do React: ela não pode sumir porque um
 * quadro mudou de lugar na tela.
 */
export class SomDosOutros {
  readonly #de = new Map<string, HTMLAudioElement>();
  readonly #como: (par: string) => { volume: number; mudo: boolean };

  /** `como`: o volume que esta pessoa tem aqui, de 0 a 100, e se ela está calada aqui. */
  constructor(como: (par: string) => { volume: number; mudo: boolean }) {
    this.#como = como;
  }

  toca(par: string, stream: MediaStream): void {
    let el = this.#de.get(par);
    if (el === undefined) {
      el = new Audio();
      el.autoplay = true;
      obterContainerDeAudio()?.appendChild(el);
      this.#de.set(par, el);
    }
    // Antes do som: quem chega já entra no volume que tem aqui.
    this.#acerta(par, el);
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => undefined);
  }

  /** Um volume, a saída ou o ensurdecer mudou. */
  acerta(): void {
    for (const [par, el] of this.#de) this.#acerta(par, el);
  }

  #acerta(par: string, el: HTMLAudioElement): void {
    const { volume, mudo } = this.#como(par);
    tocarNaSaida(el);
    el.muted = mudo;
    el.volume = Math.max(0, Math.min(100, volume * (useSettingsStore.getState().outputVolume / 100))) / 100;
  }

  /** O que se ouve aqui, para a gravação local. */
  get fluxos(): MediaStream[] {
    return [...this.#de.values()].flatMap((el) => (el.srcObject instanceof MediaStream ? [el.srcObject] : []));
  }

  larga(par: string): void {
    const el = this.#de.get(par);
    if (el === undefined) return;
    this.#de.delete(par);
    el.pause();
    el.srcObject = null;
    el.remove();
  }
}

/** Uma das chamadas do aplicativo, vista por quem cuida dos dispositivos. */
export interface ChamadaAqui {
  readonly malha: MalhaDeVoz;
  readonly camera: CameraDaChamada;
  readonly som: SomDosOutros;
  /** O microfone abriu (`null`), ou não há nenhum aberto, e por quê. */
  aoMicrofone(motivo: string | null): void;
  /** A câmera nova está no ar (`null`). Senão, a de antes já apagou, e por que a nova não ligou. */
  aoTrocarCamera(motivo: string | null): void;
}

/**
 * §10, 3.1 — o que se escolhe nas configurações, e o que se liga e se desliga do computador, vale na
 * chamada em curso. Uma vez, na partida, para todas elas.
 */
export function seguirDispositivos(chamadas: readonly ChamadaAqui[]): void {
  const emCurso = (): readonly ChamadaAqui[] => chamadas.filter((c) => c.malha.sessionId !== null);

  /** `pediram`: foi escolha da pessoa, e ela quer saber se não deu certo. */
  const reabre = (c: ChamadaAqui, pediram: boolean): void => {
    c.malha.trocarMicrofone().then(
      () => c.aoMicrofone(null),
      (e: unknown) => {
        const motivo = motivoDoErroDeMicrofone(e);
        console.log("[dispositivos] o microfone não abriu:", (e as Error | null)?.name);
        if (c.malha.microfone === null) c.aoMicrofone(motivo);
        else if (pediram) useToastStore.getState().showToast(`${motivo} O de antes continua em uso.`, "error");
      },
    );
  };
  const trocaCamera = (c: ChamadaAqui): void => {
    c.camera.ligar().then(
      () => c.aoTrocarCamera(null),
      (e: unknown) => {
        // Desligada enquanto a nova abria: foi a pessoa.
        if ((e as Error | null)?.name !== "CapturaCanceladaError") c.aoTrocarCamera(motivoDoErroDeCamera(e));
      },
    );
  };
  const volumeDeEntrada = (): void => {
    for (const c of chamadas) c.malha.definirVolumeEntrada(useSettingsStore.getState().inputVolume);
  };

  volumeDeEntrada();
  useSettingsStore.subscribe((s, antes) => {
    if (s.inputVolume !== antes.inputVolume) volumeDeEntrada();
    for (const c of emCurso()) {
      if (s.microphoneId !== antes.microphoneId || s.processamentoVoz !== antes.processamentoVoz) reabre(c, true);
      if (s.outputId !== antes.outputId || s.outputVolume !== antes.outputVolume || s.volumePorPessoa !== antes.volumePorPessoa) c.som.acerta();
      if (s.cameraId !== antes.cameraId && c.camera.ligada) trocaCamera(c);
    }
  });

  aoMudarDispositivos(() => {
    const certo = ligadoAgora("audioinput", useSettingsStore.getState().microphoneId);
    for (const c of emCurso()) {
      c.som.acerta();
      // O escolhido saiu ou voltou, ou o do sistema passou a ser outro: o que está aberto não é mais o que vale.
      const { microfone } = c.malha;
      if (microfone === null || (certo !== null && (microfone.deviceId !== certo.deviceId || microfone.groupId !== certo.groupId))) reabre(c, false);
    }
  });
  void vigiarDispositivos();

  cliente.subscribe("voice.paths", (d) => {
    const { ligou, caiu } = d as CaminhosDto;
    for (const c of emCurso()) c.malha.caminhosMudaram(ligou, caiu);
  });
  // O computador voltou a ter rede: não há por que esperar a próxima tentativa.
  window.addEventListener("online", () => {
    for (const c of emCurso()) c.malha.acordar(true);
  });
}
