/**
 * A chamada de uma conversa direta (§31.15). A mídia é a mesma de uma sala (`voz.ts`); em volta dela quase nada sobra. São
 * duas pessoas que já se aceitaram: não há lista, vez, moderação nem audiência, e a única pergunta é se a outra está do
 * outro lado. Quem responde é o núcleo, por `dm.callState`.
 *
 * **Cair não é desligar.** Se a conexão da conversa pisca, o núcleo espera a pessoa voltar e só então diz que acabou. O som
 * tem outro caminho, e nem sente.
 *
 * Voz é uma só (§15.4): há uma chamada de cada vez, e entrar numa sala encerra esta.
 */
import { CameraDaChamada, motivoDoErroDeCamera } from "./camera";
import { esquecerCameraRecebida, guardarCameraLocal, guardarCameraRecebida } from "./cameraStreams";
import { capturarCamera, MIDIA, SomDosOutros, type ChamadaAqui } from "./chamada";
import { motivoDoErroDeTela, TelaDaDm } from "./dmTela";
import { opcoesDeCaptura } from "./opcoesDeCaptura";
import { capturarTela } from "./recusaDeCaptura";
import type { MotivoResync } from "./sessao";
import { esquecerTelaRecebida, guardarTelaDoApresentador, guardarTelaRecebida } from "./telaStreams";
import { MalhaDeVoz, type NaChamada } from "./voz";
import { nomeDoContato, textoDaFalhaNaDireta } from "../features/dm/dmRegras";
import { api, cliente } from "../ipc/api";
import { codigoDoErro } from "../ipc/frames";
import { useDmCallStore } from "../store/dmCallStore";
import { useDmStore } from "../store/dmStore";
import { useIdentityStore } from "../store/identityStore";
import { useSettingsStore } from "../store/settingsStore";
import { useToastStore } from "../store/toastStore";
import { useVoiceStore } from "../store/voiceStore";

const store = useDmCallStore.getState;

/** A outra pessoa, desde que ela está do outro lado, e se o microfone dela está fechado. */
interface Ela {
  readonly par: string;
  readonly muda: boolean;
}
/** A chamada de agora. */
let corrente: { readonly conversationId: string; ela: Ela | null } | null = null;

const NA_TELA = { new: "connecting", connecting: "connecting", connected: "connected", disconnected: "connecting", failed: "failed" } as const;

const som = new SomDosOutros(() => ({ volume: 100, mudo: useVoiceStore.getState().selfDeafened }));

const malha = new MalhaDeVoz(
  {
    join: async ({ channelId: conversationId }) => {
      const r = await api.dmCallJoin(conversationId, semSom());
      if (corrente?.conversationId === conversationId && r.peerOnCall) elaEsta({ par: r.peerKey, muda: r.peerMuted });
      return {
        sessionId: r.sessionId,
        roster: corrente?.conversationId === conversationId && corrente.ela !== null ? naChamada(corrente.ela) : [],
        // Sem lista, é a própria linha de vídeo que diz quando a câmera ou a tela dela apaga.
        presencaPelaDirecao: true,
      };
    },
    // Quem conta ao núcleo é `desligar`: ele não pode esperar a vez desta fila.
    leave: async () => undefined,
    signal: ({ sdp, ice }) =>
      corrente === null
        ? Promise.resolve()
        : api.dmSignal({
            conversationId: corrente.conversationId,
            ...(sdp === undefined ? {} : { sdp }),
            ...(ice === undefined ? {} : { ice }),
          }),
    caminhos: async (_par, semCaminho) => (corrente === null ? [] : (await api.dmCallIceFor(corrente.conversationId, semCaminho)).iceServers),
  },
  MIDIA,
  {
    aoMudarPar: (par, estado) => {
      if (estado === "closed") {
        som.larga(par);
        return;
      }
      store().parMudou(NA_TELA[estado]);
      if (estado === "connected") store().conectou();
    },
    aoChegarAudio: (par, stream) => som.toca(par, stream),
    aoChegarVideo: (par, stream, _trilha, origem) => {
      if (origem === "tela") {
        guardarTelaRecebida(par, stream);
        store().telaDoPar(true);
      } else {
        guardarCameraRecebida(par, stream);
        store().cameraDoPar(true);
      }
    },
    aoSumirVideo: (par, origem) => {
      if (origem === "tela") {
        esquecerTelaRecebida(par);
        store().telaDoPar(false);
      } else {
        esquecerCameraRecebida(par);
        store().cameraDoPar(false);
      }
    },
    aoFalhar: (motivo) => store().falhou(textoDaFalhaNaDireta(motivo)),
    aoMicrofoneAusente: microfoneDaqui,
  },
);

function avisar(mensagem: string, tom: "info" | "error"): void {
  useToastStore.getState().showToast(mensagem, tom);
}

/** O nome que a tela usa para a outra pessoa. */
function quemE(conversationId: string): string {
  const { conversas, emComum } = useDmStore.getState();
  const peer = conversas.find((c) => c.conversationId === conversationId)?.peer;
  if (peer === undefined) return "Alguém";
  return nomeDoContato(peer, useSettingsStore.getState().dmNomeDoContato[conversationId], emComum[peer.key]);
}

/**
 * §8, 1.1 — o microfone fechado e o áudio desligado são os mesmos da barra de usuário e da tecla de falar: um interruptor em
 * mais de um lugar.
 */
function acertarAudio(): void {
  const { selfMuted } = useVoiceStore.getState();
  malha.definirMudo(selfMuted);
  store().definirMudo(selfMuted);
  som.acerta();
}

/** Daqui não sai nada: fechei o microfone, ou não há nenhum aberto. Para ela, um silêncio sem explicação é uma ligação que parou. */
const semSom = (): boolean => useVoiceStore.getState().selfMuted || store().erroDeMicrofone !== null;

/** Antes de entrar não há a quem contar: a entrada já leva como o microfone está. */
function contarMicrofone(): void {
  if (corrente === null || store().estado === "recebendo") return;
  void api.dmCallSetSelf(corrente.conversationId, semSom()).catch(() => undefined);
}

/** O microfone abriu (`null`), ou não há nenhum aberto, e por quê. */
function microfoneDaqui(motivo: string | null): void {
  store().microfoneFalhou(motivo);
  contarMicrofone();
}

/* ─── Chamar, atender e desligar ─────────────────────────────────── */

/** Do outro lado toca em laço até quem ligou desistir, e quem ligou pode ter saído de perto. */
export const ESPERA_POR_RESPOSTA_MS = 60_000;
let espera: ReturnType<typeof setTimeout> | undefined;

function esperarPorEla(): void {
  clearTimeout(espera);
  espera = setTimeout(() => {
    if (corrente === null) return;
    const nome = quemE(corrente.conversationId);
    avisar(store().estado === "chamando" ? `${nome}: a chamada não foi atendida.` : `A chamada com ${nome} terminou.`, "info");
    void desligar();
  }, ESPERA_POR_RESPOSTA_MS);
}

/** Com o microfone aberto, a voz dela que para de chegar é um caminho que parou. */
const naChamada = ({ par, muda }: Ela): readonly NaChamada[] => [{ keyHex: par, muted: muda }];

/**
 * A outra pessoa está do outro lado: daqui até o som passar é conexão, e não mais "Chamando…". Acontece de novo cada vez que
 * ela volta de uma queda, e aí não há por que esperar a próxima tentativa: por onde chegar a ela pode ter mudado.
 */
function elaEsta(ela: Ela): void {
  if (corrente === null) return;
  clearTimeout(espera);
  if (store().estadoDoPar !== "connected") store().parMudou("connecting");
  store().conectou();
  microfoneDela(ela);
  tela.serve();
  malha.acordar();
  malha.caminhosMudaram([ela.par], []);
}

function microfoneDela(ela: Ela): void {
  if (corrente === null) return;
  corrente.ela = ela;
  if (store().estado === "recebendo") return;
  store().parSeCalou(ela.muda);
  malha.aplicarRoster(naChamada(ela));
}

/**
 * Chamar e atender são a mesma coisa: entrar na chamada desta conversa. O microfone abre já em "Chamando…", e quem atende
 * ouve na hora.
 */
export async function chamar(conversationId: string): Promise<void> {
  if (corrente !== null && corrente.conversationId !== conversationId) {
    avisar("Você já está numa chamada.", "error");
    return;
  }
  const atendendo = store().estado === "recebendo";
  if (corrente !== null && !atendendo) return;
  if (useVoiceStore.getState().channelId !== null) useVoiceStore.getState().leave();
  // Com "Apertar para falar", o microfone só abre com a tecla.
  if (useSettingsStore.getState().pttAtivo) useVoiceStore.getState().aplicarPTT(false);
  const esta = (corrente ??= { conversationId, ela: null });
  store().chamando(conversationId);
  acertarAudio();
  if (esta.ela !== null) elaEsta(esta.ela);
  else esperarPorEla();
  void window.electron?.setVoiceActive?.(true);
  try {
    await malha.entrar({
      communityId: conversationId,
      channelId: conversationId,
      euHex: useIdentityStore.getState().identity?.id ?? "",
    });
  } catch {
    if (corrente !== esta) return;
    avisar(`Não foi possível ${atendendo ? "atender" : "ligar para"} ${quemE(conversationId)}. Tente de novo.`, "error");
    await desligar();
  }
}

/** Desligar, ou recusar. */
export async function desligar(): Promise<void> {
  if (corrente === null) return;
  const { conversationId } = corrente;
  const parou = fechar();
  await api.dmCallLeave(conversationId).catch(() => undefined);
  await parou;
}

/** O que é deste computador: a mídia para, e a tela esquece a chamada. */
function fechar(): Promise<unknown> {
  corrente = null;
  clearTimeout(espera);
  void window.electron?.setVoiceActive?.(false);
  pararTela();
  const camera = desligarCamera();
  store().encerrou();
  return Promise.all([camera, malha.sair()]);
}

/**
 * O núcleo reiniciou no meio da chamada (§15.2). O som que vai direto de uma tela à outra continua, o que passava pelo núcleo
 * procura outro caminho, e o "estou na chamada" se diz de novo. Se ainda tocava e a pessoa continua ligando, o núcleo novo
 * toca outra vez.
 */
export async function voltarAChamadaDireta(motivo: MotivoResync): Promise<void> {
  const esta = corrente;
  if (motivo.tipo !== "epoch" || esta === null) return;
  if (store().estado === "recebendo") {
    void fechar();
    return;
  }
  try {
    await malha.nucleoVoltou();
    if (corrente !== esta) return;
    const r = await api.dmCallJoin(esta.conversationId, semSom());
    if (corrente !== esta) return;
    if (r.peerOnCall) elaEsta({ par: r.peerKey, muda: r.peerMuted });
    else esperarPorEla();
  } catch (e) {
    // Reiniciou outra vez no meio da pergunta: ela é refeita quando ele voltar.
    if (corrente !== esta || codigoDoErro(e) === "E_CORE_RESTARTED") return;
    avisar(`A chamada com ${quemE(esta.conversationId)} terminou.`, "info");
    void desligar();
  }
}

/** O interruptor é o da barra de usuário; quem fecha o som é a assinatura lá embaixo. */
export function definirMudo(mudo: boolean): void {
  if (useVoiceStore.getState().selfMuted !== mudo) useVoiceStore.getState().toggleMute();
}

/* ─── A câmera e a tela ──────────────────────────────────────────── */

function cameraApagou(motivo: string): void {
  guardarCameraLocal(null);
  store().cameraFalhou(motivo);
}

const camera = new CameraDaChamada(
  malha,
  { capturar: capturarCamera },
  {
    aoEncerrarNaFonte: () => {
      cameraApagou("A câmera foi desconectada.");
      void camera.desligar();
    },
  },
);

/** Dois cliques com a pergunta do sistema aberta não abrem duas câmeras. */
let abrindoCamera = false;

/** Uma câmera que não liga não é falha da chamada: o motivo dela tem faixa própria (§20.1). */
export async function ligarCamera(): Promise<void> {
  if (store().estado !== "na-chamada" || abrindoCamera) return;
  abrindoCamera = true;
  try {
    await camera.ligar();
    guardarCameraLocal(camera.stream);
    store().cameraMudou(true);
  } catch (e) {
    // Desligada enquanto o sistema ainda perguntava: foi a pessoa.
    if ((e as Error | null)?.name !== "CapturaCanceladaError") cameraApagou(motivoDoErroDeCamera(e));
  } finally {
    abrindoCamera = false;
  }
}

export function desligarCamera(): Promise<void> {
  guardarCameraLocal(null);
  store().cameraMudou(false);
  return camera.desligar();
}

const tela: TelaDaDm = new TelaDaDm(
  malha,
  {
    declararSessao: async (a) => {
      await window.electron?.declareCaptureSession?.(a);
    },
    capturar: ({ kind, audio }) => capturarTela(opcoesDeCaptura(kind, audio)),
  },
  { aoEncerrarNaFonte: pararTela },
);

export async function iniciarTela(a: {
  kind: "screen" | "window";
  sourceId?: string | null;
  audio: boolean;
}): Promise<void> {
  if (corrente === null || store().estado !== "na-chamada") return;
  // O erro da tentativa anterior não é desta: quem desiste agora não pode ficar com ele na tela.
  store().telaFalhou(null);
  try {
    await tela.iniciar({ conversationId: corrente.conversationId, ...a });
  } catch (e) {
    const motivo = motivoDoErroDeTela(e);
    if (motivo !== null) store().telaFalhou(motivo);
    return;
  }
  guardarTelaDoApresentador(tela.stream);
  store().telaMudou(true);
}

export function pararTela(): void {
  guardarTelaDoApresentador(null);
  store().telaMudou(false);
  tela.parar();
}

/* ─── O que o núcleo conta ───────────────────────────────────────── */

function mudouDoOutroLado({
  conversationId,
  peerKey,
  on,
  muted = false,
}: {
  conversationId: string;
  peerKey: string;
  on: boolean;
  muted?: boolean;
}): void {
  const tocando = store().estado === "recebendo";
  if (corrente?.conversationId === conversationId) {
    if (on) {
      if (tocando) microfoneDela({ par: peerKey, muda: muted });
      else elaEsta({ par: peerKey, muda: muted });
      return;
    }
    // Saiu, caiu de vez ou bloqueou: daqui não se distinguem, e a frase não escolhe (L-28).
    const nome = quemE(conversationId);
    avisar(tocando ? `Chamada perdida de ${nome}.` : `A chamada com ${nome} terminou.`, "info");
    void desligar();
    return;
  }
  if (!on) return;
  if (corrente !== null || useVoiceStore.getState().channelId !== null) {
    void api.dmCallLeave(conversationId).catch(() => undefined);
    avisar(`${quemE(conversationId)} ligou, mas você já está numa chamada.`, "info");
    return;
  }
  corrente = { conversationId, ela: { par: peerKey, muda: muted } };
  store().recebendo(conversationId);
}

export function assinarDmVoz(): ChamadaAqui {
  cliente.subscribe("dm.callState", (d) => mudouDoOutroLado(d as Parameters<typeof mudouDoOutroLado>[0]));
  cliente.subscribe("dm.callMuted", (d) => {
    const { conversationId, peerKey, muted } = d as { conversationId: string; peerKey: string; muted: boolean };
    if (corrente?.conversationId === conversationId) microfoneDela({ par: peerKey, muda: muted });
  });
  cliente.subscribe("dm.signal", (d) => {
    const { conversationId, ...recado } = d as { conversationId: string; peerKey: string; sdp?: string; ice?: string };
    if (corrente?.conversationId === conversationId) malha.aplicarSinal(recado);
  });
  useVoiceStore.subscribe((s, antes) => {
    if (corrente === null || (s.selfMuted === antes.selfMuted && s.selfDeafened === antes.selfDeafened)) return;
    acertarAudio();
    if (s.selfMuted !== antes.selfMuted) contarMicrofone();
  });
  return {
    malha,
    camera,
    som,
    aoMicrofone: microfoneDaqui,
    aoTrocarCamera: (motivo) => {
      if (motivo !== null) {
        cameraApagou(motivo);
        return;
      }
      guardarCameraLocal(camera.stream);
      store().cameraMudou(true);
    },
  };
}
