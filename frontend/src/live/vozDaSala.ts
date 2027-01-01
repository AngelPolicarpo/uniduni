/**
 * A chamada de uma sala (§17). Aqui se encontram o estado que a tela lê (`voiceStore`), a mídia (`voz.ts`,
 * `camera.ts`, `tela.ts`) e o núcleo; nenhum deles conhece os outros.
 *
 * Começar e acabar é sempre a store que decide. O que o núcleo conta passa por ela antes da mídia.
 */
import type { Distribuicao } from "./distribuicao";
import { CameraDaChamada, motivoDoErroDeCamera } from "./camera";
import { esquecerCameraRecebida, guardarCameraLocal, guardarCameraRecebida } from "./cameraStreams";
import { capturarCamera, MIDIA, SomDosOutros, type ChamadaAqui } from "./chamada";
import { acharMonitorDeSistema } from "./dispositivos";
import { desligar as desligarDmVoz } from "./dmVoz";
import { descartarGravacao } from "./gravacao";
import { opcoesDeCaptura } from "./opcoesDeCaptura";
import { CapturaRecusada, capturarTela, motivoDaFalhaDeCaptura } from "./recusaDeCaptura";
import type { MotivoResync } from "./sessao";
import { EstrelaDeTela } from "./tela";
import { esquecerTelaRecebida, guardarTelaDoApresentador, guardarTelaRecebida } from "./telaStreams";
import { estaFalando } from "./vad";
import { MalhaDeVoz } from "./voz";
import type { MeshStatus } from "../domain/types";
import { api, cliente, type ShareViewerHealthDto, type VoiceRosterEntry } from "../ipc/api";
import { codigoDoErro } from "../ipc/frames";
import { selectChannel, useCommunityStore } from "../store/communityStore";
import { useToastStore } from "../store/toastStore";
import { atualizarPlateia, limparPlateia, receberPlateia } from "../store/plateiaStore";
import { useSettingsStore, volumeDaPessoa } from "../store/settingsStore";
import { motivoDoFim, useVoiceStore, type FalhaDaMusica, type FilaDaSala } from "../store/voiceStore";

const voz = useVoiceStore.getState;

/** Como a ligação com uma pessoa aparece no quadro dela. `null`: ela não está mais na chamada. */
const NO_QUADRO: Record<RTCPeerConnectionState, MeshStatus | null> = {
  new: "connecting",
  connecting: "connecting",
  connected: "ok",
  disconnected: "degraded",
  failed: "failed",
  closed: null,
};

export function configurarVoz(): ChamadaAqui {
  /** É nesta sala que a pessoa quer estar? Ela pode ter saído, ou trocado, enquanto o núcleo respondia. */
  const aindaQuer = (channelId: string): boolean => voz().channelId === channelId && voz().semChamada === null;
  /** Sobe a cada entrada e a cada saída. O `sessionId` não distingue duas chamadas: o de uma sala é sempre o mesmo. */
  let chamada = 0;
  let distribuicao: Distribuicao | undefined;

  const som = new SomDosOutros((par) => ({
    volume: volumeDaPessoa(useSettingsStore.getState(), voz().communityId, par),
    // Quem está fora da vez não se ouve aqui, mande o aplicativo dela o que mandar.
    mudo: voz().selfDeafened || voz().participants.some((p) => p.semVez === true && p.identityId === par),
  }));

  const malha: MalhaDeVoz = new MalhaDeVoz(
    {
      join: async (a) => {
        const { selfMuted: muted, selfDeafened: deafened } = voz();
        // Só agora: a chamada de antes já acabou, e o microfone desta ainda não abriu.
        malha.definirMudo(muted);
        const r = await enquantoAbre(
          () => api.voiceJoin({ communityId: a.communityId, channelId: a.channelId, muted, deafened }),
          () => aindaQuer(a.channelId),
        );
        if (aindaQuer(a.channelId)) {
          voz().aplicarRoster(r.roster);
          atualizarPlateia(voz().localId ?? "", r.roster, (id, dado) => malha.enviarPlateia(id, dado));
        }
        return { sessionId: r.sessionId, roster: r.roster };
      },
      leave: (a) => api.voiceLeave(a?.sessionId),
      signal: (a) => api.voiceSignal(a),
      caminhos: (par, semCaminho) => api.voiceIceFor(par, semCaminho).then((r) => r.iceServers),
    },
    MIDIA,
    {
      aoDistribuir: (par, dado) => distribuicao?.receber(par, dado),
      aoRondar: () => distribuicao?.ronda(recalcular),
      aoMudarPar: (par, estado) => {
        if (estado === "closed") som.larga(par);
        voz().aplicarEstadoDoPar(par, NO_QUADRO[estado]);
      },
      aoChegarAudio: (par, stream) => som.toca(par, stream),
      aoChegarVideo: (par, stream, _trilha, origem) => {
        if (origem === "camera") {
          guardarCameraRecebida(par, stream);
          voz().cameraDoParChegou(par);
          return;
        }
        const tela = voz().shares.find((s) => s.presenterId.toLowerCase() === par);
        if (!tela || tela.oculto || tela.recebendoViaPar || tela.semBanda) return;
        guardarTelaRecebida(par, stream);
        voz().telaChegou(tela.sessionId);
        voz().telaDoParChegou();
      },
      // Quem diz se ela está com a câmera ligada é a sala. Aqui só se solta a imagem que parou.
      aoSumirVideo: (par, origem) => {
        if (origem === "camera") {
          esquecerCameraRecebida(par);
          return;
        }
        if (voz().shares.some(t => t.presenterId.toLowerCase() === par && (t.recebendoViaPar || t.semBanda))) return;
        esquecerTelaRecebida(par);
        voz().telaDoParChegou();
      },
      aoFalhar: ({ texto }) => voz().falhouAoConectar(texto),
      aoMicrofoneAusente: (motivo) => voz().microfoneCaiu(motivo),
      // O que se grava é a chamada, e ela acabou. A câmera e a tela quem para é a store.
      aoPlateia: receberPlateia,
      aoSair: () => {
        distribuicao?.sair();
        limparPlateia();
        descartarGravacao();
      },
    },
  );

  const fala = new Fala(malha);

  voz().configurarVoz({
    entrar: async (a) => {
      const minha = ++chamada;
      // Carregar a distribuição só na primeira chamada. Uma falha no módulo
      // de vídeo preserva a entrada na voz e o envio direto do WebRTC.
      if (!distribuicao) void import("./distribuicao").then(m => {
        distribuicao ??= new m.Distribuicao(malha);
      }).catch(() => console.warn("[tela] distribuição indisponível, usando envio direto"));
      // Voz é uma só (§15.4): a conversa direta em chamada desliga antes.
      await desligarDmVoz().catch(() => undefined);
      if (minha !== chamada) return;
      await malha.entrar({ communityId: a.communityId, channelId: a.channelId, euHex: a.localId });
      if (minha !== chamada) return;
      void window.electron?.setVoiceActive?.(true);
      fala.liga();
    },
    sair: () => {
      chamada++;
      void window.electron?.setVoiceActive?.(false);
      fala.desliga();
      return malha.sair();
    },
    mudarSelf: (patch) => void api.voiceSetSelf(patch).catch(() => undefined),
    definirMudo: (mudo) => malha.definirMudo(mudo),
    definirSurdo: () => som.acerta(),
    definirMudoImpositivo: (imposto) => malha.definirMudoImpositivo(imposto),
    definirMusica: async (ligada, pedidoAtual) => {
      const minha = chamada;
      if (ligada) return { erro: await ligarMusica(malha, () => minha === chamada && (pedidoAtual?.() ?? true)) };
      malha.desativarMusica();
      return { erro: null };
    },
    definirVolumeMusica: (volume) => malha.definirVolumeMusica(volume / 100),
    definirReverb: (ajuste) => malha.definirReverb(ajuste),
    mutarParticipante: async (identityKey, muted) => {
      await api.voiceMuteParticipant({ identityKey, muted });
    },
    fluxosParaGravacao: () => (malha.streamLocal === null ? som.fluxos : [...som.fluxos, malha.streamLocal]),
  });

  voz().configurarFila({
    entrar: async (a) => {
      await api.voiceQueueJoin(a);
    },
    sair: async (a) => {
      await api.voiceQueueLeave(a);
    },
    escolher: async (a) => {
      await api.voiceQueueChoice(a);
    },
    moderar: async (a) => {
      await api.voiceQueueModerate(a);
    },
  });

  cliente.subscribe("voice.roster", (d) => {
    const { communityId, channelId, participants } = d as { communityId?: string; channelId: string; participants: VoiceRosterEntry[] };
    // A lista da sala de antes, ou a de antes de eu entrar, não é a desta chamada.
    if (malha.sessionId === null || malha.entrando || channelId !== voz().channelId || (communityId && communityId !== voz().communityId)) return;
    voz().aplicarRoster(participants);
    atualizarPlateia(voz().localId ?? "", participants, (id, dado) => malha.enviarPlateia(id, dado));
    malha.aplicarRoster(participants);
    som.acerta();
    const eu = voz().localId?.toLowerCase();
    fala.sabem(participants.some((p) => p.speaking === true && p.keyHex.toLowerCase() === eu));
  });

  cliente.subscribe("voice.signal", (d) => malha.aplicarSinal(d as { peerKey: string; sdp?: string; ice?: string }));

  cliente.subscribe("voice.moved", (d) => {
    const { sessionId, communityId, channelId, destinationSessionId } = d as {
      sessionId: string; communityId: string; channelId: string; destinationSessionId: string;
    };
    const { localId } = voz();
    const destino = selectChannel(useCommunityStore.getState(), channelId);
    if (malha.entrando || malha.sessionId !== sessionId || !localId || voz().communityId !== communityId ||
      destino?.communityId !== communityId || destino.type !== "voice") {
      void api.voiceLeave(destinationSessionId).catch(() => undefined);
      if (!malha.entrando && malha.sessionId === sessionId) voz().encerrada("A sala de destino está indisponível.", false);
      return;
    }
    useVoiceStore.setState({ selfMuted: true, mudoAntesDeEnsurdecer: true });
    voz().join(destino, localId);
    useToastStore.getState().showToast(`A moderação moveu você para ${destino.name}. Seu microfone está fechado.`, "info");
  });

  // Tiraram a pessoa da sala, ou a sala acabou. A saída que ela pede não passa por aqui.
  cliente.subscribe("voice.revoked", (d) => {
    const { sessionId, code } = d as { sessionId: string; code: string };
    if (malha.entrando || malha.sessionId !== sessionId) return;
    console.log(`[voz] a chamada acabou: ${code}`);
    voz().encerrada(motivoDoFim(code), code === "E_CHANNEL_FULL" || code === "E_TIMED_OUT");
  });

  // Quem está em cada sala, para quem olha de fora (§15.5).
  cliente.subscribe("voice.occupancyChanged", (d) => {
    const { channelId, firstKeys, count } = d as { channelId: string; firstKeys: string[]; count: number };
    useCommunityStore.getState().aplicarOcupacaoDeVoz(channelId, firstKeys, count);
  });

  cliente.subscribe("voice.queueChanged", (d) => {
    const fila = d as FilaDaSala & { communityId?: string };
    if (fila.communityId && fila.communityId !== voz().communityId) return;
    voz().aplicarFila(fila);
  });

  const recalcular = configurarTela(malha, () => distribuicao);
  useSettingsStore.subscribe((s, antes) => {
    if (s.redeDeVideo !== antes.redeDeVideo) distribuicao?.ronda(recalcular, true);
  });
  return { malha, som, ...configurarCamera(malha), aoMicrofone: (motivo) => voz().microfoneCaiu(motivo) };
}

/**
 * O núcleo reiniciou no meio da chamada (§15.2): a sala que ele tinha acabou, e não há quem avise. A tela pede a
 * mesma sala de novo, como em "Tentar de novo". Quem foi posto para fora não volta sozinho.
 */
export function reentrarVozSePreciso(motivo: MotivoResync): void {
  const { semChamada, retryJoin } = voz();
  if (motivo.tipo === "epoch" && (semChamada === null || semChamada.por === "falha")) retryJoin();
}

/** Quanto uma comunidade pode levar para abrir, e de quanto em quanto se pergunta. */
const ABRE_EM_ATE_MS = 15_000;
const PERGUNTA_MS = 500;

/**
 * Logo depois de o núcleo reiniciar, a comunidade ainda está abrindo, e a sala dela recusa com `E_NOT_READY`: o pedido se
 * repete enquanto for o que a pessoa quer.
 */
async function enquantoAbre<T>(pede: () => Promise<T>, aindaQuer: () => boolean): Promise<T> {
  const ate = performance.now() + ABRE_EM_ATE_MS;
  for (;;) {
    try {
      return await pede();
    } catch (e) {
      if (codigoDoErro(e) !== "E_NOT_READY" || performance.now() > ate) throw e;
      await new Promise((r) => setTimeout(r, PERGUNTA_MS));
      if (!aindaQuer()) throw e;
    }
  }
}

/* ─── Quem está falando (§17.6) ──────────────────────────────────── */

const MEDE_A_FALA_MS = 250;
/** Uma pausa entre duas palavras não é o fim da fala: sem isto o indicador piscava, e cada virada é um aviso a cada pessoa. */
const PAUSA_MS = 700;

/** Mede o microfone, e conta à sala quando a pessoa começa e para de falar: um aviso por vez, e só na virada. */
class Fala {
  readonly #malha: MalhaDeVoz;
  #relogio: ReturnType<typeof setInterval> | null = null;
  #falando = false;
  #ouviEm = -Infinity;
  /** O que a sala sabe. */
  #dito = false;
  #contando = false;

  constructor(malha: MalhaDeVoz) {
    this.#malha = malha;
  }

  liga(): void {
    this.desliga();
    this.#relogio = setInterval(() => this.#mede(), MEDE_A_FALA_MS);
  }

  desliga(): void {
    if (this.#relogio !== null) clearInterval(this.#relogio);
    this.#relogio = null;
    this.#falando = this.#dito = false;
    this.#ouviEm = -Infinity;
  }

  /** A sala contou como me vê. Se um aviso se perdeu, o próximo instante o repete. */
  sabem(falando: boolean): void {
    this.#dito = falando;
  }

  #mede(): void {
    // Fora da vez o microfone continua captando, e quem tosse acenderia o próprio quadro para todos.
    const nivel = this.#malha.vozAudivel ? this.#malha.nivelDeVoz() : 0;
    if (nivel === null) return;
    // A sensibilidade vai de 0, que só ouve voz alta, a 100, que ouve um sussurro.
    const limiar = 0.31 - useSettingsStore.getState().sensibilidadeVoz * 0.003;
    const agora = performance.now();
    if (estaFalando(nivel, limiar, this.#falando)) this.#ouviEm = agora;
    // Quem se cala pelo botão, ou sai da vez, se apaga na hora.
    else if (!this.#malha.vozAudivel) this.#ouviEm = -Infinity;
    const falando = (this.#falando = agora - this.#ouviEm < PAUSA_MS);
    if (falando === this.#dito || this.#contando) return;
    this.#contando = true;
    void api
      .voiceSetSelf({ speaking: falando })
      .then(() => this.sabem(falando))
      .catch(() => undefined)
      .finally(() => {
        this.#contando = false;
      });
  }
}

/* ─── Modo Música (§17.5) ────────────────────────────────────────── */

function soltar(stream: MediaStream): void {
  for (const t of stream.getTracks()) t.stop();
}

/** `null`: o som do computador está na chamada. */
async function ligarMusica(malha: MalhaDeVoz, aindaVale: () => boolean): Promise<FalhaDaMusica | null> {
  try {
    // O processo principal só entrega o som do computador a quem o núcleo autorizou.
    const { sessionId } = await api.musicStart();
    if (!aindaVale()) return "cancelada";
    await window.electron?.declareCaptureSession?.({ sessionId, kind: "screen", mode: "music" });
  } catch (e) {
    const codigo = codigoDoErro(e);
    if (codigo === "E_PERMISSION_DENIED") return "negado";
    return codigo === "E_SESSION_GONE" ? "sem-chamada" : "recusada";
  }
  if (!aindaVale()) return "cancelada";
  const sistema = await somDoSistema(aindaVale);
  if (typeof sistema === "string") return sistema;
  // A caixa do sistema pode ficar aberta até depois de uma troca de turno.
  if (!aindaVale()) {
    soltar(sistema);
    return "cancelada";
  }
  for (const t of sistema.getAudioTracks()) t.onended = () => { if (aindaVale()) voz().musicaCaiu(); };
  if (malha.ativarMusica(sistema)) return null;
  soltar(sistema);
  return "sem-mistura";
}

async function somDoSistema(aindaVale: () => boolean): Promise<MediaStream | FalhaDaMusica> {
  const suporte = await (window.electron?.captureSupport?.() ?? Promise.resolve(null)).catch(() => null);
  if (!aindaVale()) return "cancelada";
  if (suporte?.screen === false) return somDoMonitor(aindaVale);
  let captura: MediaStream;
  try {
    captura = await capturarTela(opcoesDeCaptura("screen", true));
  } catch (e) {
    console.log("[musica] a captura não veio:", e instanceof Error ? `${e.name}: ${e.message}` : e);
    // Aqui o processo principal não separa fechar a caixa do sistema de uma captura que quebrou. Onde há caixa,
    // fica o que é comum, e desistir não mostra erro.
    const fechou = suporte?.systemPicker === true && e instanceof CapturaRecusada && e.desfecho === "falha-no-caminho";
    return fechou || motivoDaFalhaDeCaptura(e) === null ? "cancelada" : "recusada";
  }
  // A imagem só trouxe o som.
  for (const t of captura.getVideoTracks()) t.stop();
  if (captura.getAudioTracks().length > 0) return captura;
  soltar(captura);
  return "sem-som";
}

/**
 * Onde o sistema não entrega o próprio som, resta uma entrada que a pessoa tenha criado para isso (um "monitor"). Quem a
 * reconhece é o nome, que só aparece depois de haver permissão para o microfone.
 */
async function somDoMonitor(aindaVale: () => boolean): Promise<MediaStream | FalhaDaMusica> {
  const { mediaDevices } = navigator;
  try {
    let lista = await mediaDevices.enumerateDevices();
    if (!aindaVale()) return "cancelada";
    if (lista.some((d) => d.deviceId !== "" && d.label === "")) {
      soltar(await mediaDevices.getUserMedia({ audio: true }));
      if (!aindaVale()) return "cancelada";
      lista = await mediaDevices.enumerateDevices();
      if (!aindaVale()) return "cancelada";
    }
    const monitor = acharMonitorDeSistema(lista);
    if (monitor === null) return "indisponivel";
    // O tratamento da voz estragaria a música.
    return await mediaDevices.getUserMedia({
      audio: { deviceId: { exact: monitor }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch {
    return "indisponivel";
  }
}

/* ─── A minha câmera (§17.2) ─────────────────────────────────────── */

function configurarCamera(malha: MalhaDeVoz): Pick<ChamadaAqui, "camera" | "aoTrocarCamera"> {
  /** Ela apagou sem a pessoa pedir: o botão apaga junto, e os outros precisam saber. */
  const caiu = (motivo: string): void => {
    guardarCameraLocal(null);
    voz().cameraCaiu(motivo);
    void api.voiceSetSelf({ cameraOn: false }).catch(() => undefined);
  };

  const camera: CameraDaChamada = new CameraDaChamada(
    malha,
    { capturar: capturarCamera },
    {
      aoEncerrarNaFonte: () => {
        caiu("A câmera foi desconectada.");
        void camera.desligar();
      },
    },
  );

  voz().configurarCamera({
    ligar: async () => {
      try {
        await camera.ligar();
      } catch (e) {
        return { erro: motivoDoErroDeCamera(e) };
      }
      guardarCameraLocal(camera.stream);
      return { erro: null };
    },
    desligar: () => {
      guardarCameraLocal(null);
      return camera.desligar();
    },
  });

  return {
    camera,
    aoTrocarCamera: (motivo) => {
      if (motivo !== null) {
        caiu(motivo);
        return;
      }
      guardarCameraLocal(camera.stream);
      voz().cameraDoParChegou(voz().localId ?? "");
    },
  };
}

/* ─── As telas compartilhadas (§17.5) ────────────────────────────── */

function configurarTela(malha: MalhaDeVoz, distribuicao: () => Distribuicao | undefined): () => void {
  const estrela = new EstrelaDeTela(
    {
      start: (a) => api.shareStart(a),
      stop: (a) => api.shareStop(a),
      join: (a) => api.shareJoin(a),
      leave: (a) => api.shareLeave(a),
      setQuality: (a) => api.shareSetQuality(a),
      report: (a) => api.shareReport(a),
    },
    malha,
    {
      declararSessao: async (a) => {
        await window.electron?.declareCaptureSession?.(a);
      },
      capturar: ({ kind, audio }) => capturarTela(opcoesDeCaptura(kind, audio)),
    },
    {
      distribuir: (id, imagem, pedidos, som) => distribuicao()?.distribuir(id, imagem, pedidos, som) ?? pedidos,
      aoParar: () => distribuicao()?.parar(),
      aoFalhar: (motivo) => voz().telaFalhou(motivo),
      aoEncerrarNaFonte: () => voz().stopShare(),
      aoMudarSemCaminho: (pares) => voz().telaSemCaminho(pares),
    },
  );

  const assistir = async (sessionId: string): Promise<{ erro: string | null }> => {
    try {
      // Quem para e recomeça depressa manda pela mesma ligação, sem um silêncio no meio: sem isto, a imagem nova
      // não contaria como chegada.
      malha.rearmarVideo(await estrela.assistir(sessionId), "tela");
      return { erro: null };
    } catch (e) {
      console.log(`[tela] não deu para assistir: ${codigoDoErro(e)}`);
      return { erro: "Não foi possível entrar na transmissão." };
    }
  };

  voz().configurarTela({
    apresentar: async ({ channelId, quality, kind, sourceId, audio }) => {
      const { sessionId } = await estrela.apresentar({ channelId, quality, kind, sourceId, audio });
      guardarTelaDoApresentador(estrela.stream);
      return { sessionId, sourceLabel: estrela.rotuloDaFonte, comAudio: estrela.comAudio };
    },
    parar: () => {
      guardarTelaDoApresentador(null);
      return estrela.parar();
    },
    assistir,
    deixarDeAssistir: (sessionId) => {
      const tela = voz().shares.find(t => t.sessionId === sessionId);
      distribuicao()?.cancelar(sessionId);
      if (tela) esquecerTelaRecebida(tela.presenterId);
      return estrela.deixarDeAssistir(sessionId);
    },
    definirQualidade: (sessionId, quality) => estrela.definirQualidade(sessionId, quality).then(() => true),
    definirCaptura: (a) => estrela.definirCaptura(a),
    perfilDeCaptura: () => estrela.perfilDeCaptura(),
    viaAjuda: (par) => malha.viaAjuda(par),
  });

  cliente.subscribe("share.started", (d) => {
    const { sessionId, presenterKey, channelId } = d as { sessionId: string; presenterKey: string; channelId: string };
    voz().telaComecou({ sessionId, presenterKey, channelId });
  });

  cliente.subscribe("share.stopped", (d) => {
    const { sessionId, presenterKey } = d as { sessionId: string; presenterKey: string };
    distribuicao()?.cancelar(sessionId);
    esquecerTelaRecebida(presenterKey);
    voz().telaParou(sessionId);
  });

  // Só a minha: deixei de poder compartilhar. O `share.stopped` vem logo atrás.
  cliente.subscribe("share.failed", (d) => {
    voz().telaFalhou("Você não pode mais compartilhar a tela neste canal.", (d as { sessionId: string }).sessionId);
  });

  cliente.subscribe("share.viewersChanged", (d) => {
    voz().telaMudouEspectadores(d as { sessionId: string; viewerCount: number });
  });

  // Quem assiste à minha, e com que qualidade ela vai a cada um.
  cliente.subscribe("share.health", (d) => {
    const { sessionId, viewers } = d as { sessionId: string; viewers: ShareViewerHealthDto[] };
    voz().telaMediuSaude(viewers);
    estrela.aplicarSaude(sessionId, viewers);
  });
  return () => estrela.recalcular();
}
