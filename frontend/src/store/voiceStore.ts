import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { armazenamentoPorConta } from "./persistenciaPorConta";
import { useSettingsStore } from "./settingsStore";
import { useCommunityStore } from "./communityStore";
import type { Destino } from "./uiStore";
import { useToastStore } from "./toastStore";
import { codigoDoErro } from "../ipc/frames";
import type { Channel, MeshStatus, ScreenShareSession, VoiceParticipant } from "../domain/types";
import type { EscolhaDaFila, ModeracaoDaFila, ShareViewerHealthDto, VoiceRosterEntry } from "../ipc/api";
import { motivoDaFalhaDeCaptura } from "../live/recusaDeCaptura";
import { motivoDaRecusa } from "../live/recusas";
import { limitarVolume } from "../live/ganho";
import { SEM_REVERB, type Reverb } from "../live/reverb";

/**
 * A chamada de voz e o compartilhamento de tela (§9, 2.3 / 2.3.1 / 2.4 · fluxos B5, B6, B7 e C11).
 *
 * A chamada é **independente da navegação** (§4, C11): mora aqui, e não na comunidade ou no canal
 * abertos, e por isso sobrevive à troca dos dois. Só existe uma por vez.
 *
 * Aqui fica o ESTADO que a tela lê. Quem fala com o microfone, a câmera e as outras pessoas está em
 * `live/`, atrás das portas abaixo, e nenhum `MediaStream` as atravessa. Sem porta (teste de
 * componente) o estado muda e nada acontece de verdade, o que é ausência, e não simulação.
 */

/* ─── Tipos ──────────────────────────────────────────────────────── */

/**
 * `connecting` até a primeira pessoa conectar, ou até se saber que não há mais ninguém na sala.
 * `failed` é a chamada que não conectou com ninguém no prazo, e também a que não existe mais
 * (`semChamada`).
 */
export type VoiceStage = "connecting" | "connected" | "failed";

/**
 * §11 B7 — por que não há chamada, com a tela dela ainda aberta para dizer: a pessoa não pode entrar
 * (`recusa`), o núcleo não respondeu (`falha`), ou a chamada acabou com ela dentro (`encerramento`).
 *
 * Não é o `failed` da chamada que não conectou com ninguém: ali a pessoa está na sala, de microfone
 * aberto, e os controles valem. Aqui não há o que controlar nem quem mostrar.
 */
export interface SemChamada {
  por: "recusa" | "falha" | "encerramento";
  /** Um pedido novo pode ter outra resposta. */
  adiantaTentar: boolean;
}

/** O que os outros da sala veem de mim. */
type DeMim = { muted?: boolean; deafened?: boolean; cameraOn?: boolean; speaking?: boolean };

/** Por que o Modo Música não ligou. Cada falha pede uma coisa diferente de quem clicou. */
export type FalhaDaMusica =
  /** Este sistema não entrega o som do computador. Só isto pode dizer "nesta plataforma". */
  | "indisponivel"
  /** Falta a permissão. */
  | "negado"
  /** Não há sala em que tocar. */
  | "sem-chamada"
  /** A pessoa fechou a caixa do sistema: é desistência, e não mostra erro. */
  | "cancelada"
  /** O sistema recusou, e o porquê está no registro do processo principal. */
  | "recusada"
  /** A captura veio sem som. */
  | "sem-som"
  /** O som veio, e não há como misturá-lo com a voz. */
  | "sem-mistura";

export interface PortaDeMalha {
  entrar: (a: { communityId: string; channelId: string; localId: string }) => Promise<void>;
  sair: () => Promise<void>;
  /** O que acende os ícones dos outros. Nada disto corta som: quem corta são os três seguintes. */
  mudarSelf: (patch: DeMim) => void;
  definirMudo: (mudo: boolean) => void;
  definirSurdo: (surdo: boolean) => void;
  /** Fora da vez, ou calada por quem modera: nem a voz nem a música saem. */
  definirMudoImpositivo: (imposto: boolean) => void;
  definirMusica: (ligada: boolean, pedidoAtual?: () => boolean) => Promise<{ erro: FalhaDaMusica | null }>;
  /** Em porcentagem do nível capturado. */
  definirVolumeMusica: (volume: number) => void;
  definirReverb?: (ajuste: Reverb) => void;
  /** Pede ao computador de outra pessoa que feche o microfone dela, ou desfaça isso. */
  mutarParticipante: (identityKey: string, muted: boolean) => Promise<void>;
  /** O que a gravação local mistura: quem se ouve aqui, e o que sai daqui. */
  fluxosParaGravacao: () => MediaStream[];
}

/** A câmera. `ligar` não lança: não abrir é um desfecho previsto, e volta como motivo em português. */
export interface PortaDeCamera {
  ligar: () => Promise<{ erro: string | null }>;
  desligar: () => Promise<void>;
}

/** A fila do karaokê (§16.4). As recusas chegam pelo código. */
export interface PortaDeFila {
  entrar: (a: { communityId: string; channelId: string }) => Promise<void>;
  sair: (a: { communityId: string; channelId: string }) => Promise<void>;
  moderar: (a: { communityId: string; channelId: string } & ModeracaoDaFila) => Promise<void>;
  escolher: (a: { communityId: string; channelId: string; action: EscolhaDaFila }) => Promise<void>;
}

export interface FilaDaSala {
  channelId: string;
  open: boolean;
  paused?: boolean;
  items: Array<{ keyHex: string; queuedAt: number; repetir?: boolean }>;
  turn: { keyHex: string; endsAt: number; durationMs?: number; pausedRemainingMs?: number; repetir?: boolean } | null;
}

/** Uma linha da lista de quem está na sala. */
export type QuemEstaNaSala = Pick<VoiceRosterEntry, "keyHex"> & Partial<VoiceRosterEntry>;

/** §17.5 — `starting` até haver imagem. */
export type SharePhase = "available" | "starting" | "live" | "failed";

export type ShareQuality = ScreenShareSession["quality"];

export interface ActiveShare extends ScreenShareSession {
  /**
   * Com várias telas no canal, é a chave de tudo. Vazia enquanto a MINHA ainda não tem uma, e quem a
   * identifica nesse intervalo é `presenterId`.
   */
  sessionId: string;
  phase: SharePhase;
  /**
   * A imagem já chegou aqui alguma vez. Ausente, não se sabe se quem compartilha terminou de escolher
   * o que mostrar: `share.started` sai antes da captura. É o que separa "esperando" de "a imagem se
   * perdeu" quando o prazo estoura.
   */
  chegou?: boolean;
  /** O que passa pela rede agora. Só o apresentador conhece o conjunto da distribuição. */
  distribuicao?: { colaboradores: string[]; atendidos: string[]; kbps: number; teto: number };
  recebendoViaPar?: boolean;
  semBanda?: boolean;
  repassando?: number;
  pedido?: number;
  /** Só em `starting`, passado o prazo: por que ainda não há imagem. Ausente = "Preparando…". */
  espera?: string | null;
  /** Só na MINHA: quem pediu para ver e não recebe, porque a ligação passa pelo computador de outra pessoa. */
  semCaminho?: readonly string[];
  /**
   * §17.5 — quem assiste ocultou **esta**. Ocultar é deixar de receber: quem apresenta para de mandar,
   * e o que ela custava em rede e processador vai a zero. A voz não muda, nem os outros que assistem.
   */
  oculto: boolean;
  /** Como a fonte se chama, dito pelo sistema. */
  sourceLabel: string;
  /** A captura veio com som: medido na trilha, e não no que foi pedido. Só quem apresenta sabe. */
  comAudio: boolean;
  motivoDaFalha: string | null;
  /** Como está a rede de cada um que assiste. Só na MINHA. */
  saude: ShareViewerHealthDto[];
}

/** §17.5 — o que a captura está entregando. `null` é "como a fonte entregar", que é o padrão. */
export interface PerfilDeCaptura {
  height: number | null;
  frameRate: number | null;
}

/** O que foi escolhido no seletor de fonte. */
interface FonteDaTela {
  kind: "screen" | "window";
  /** `null` é "a primeira do tipo". */
  sourceId: string | null;
  audio: boolean;
}

export interface PortaDeTelaStore {
  apresentar: (
    a: { communityId: string; channelId: string; localId: string; quality: ShareQuality } & FonteDaTela,
  ) => Promise<{ sessionId: string; sourceLabel: string; comAudio: boolean }>;
  parar: () => Promise<void>;
  /** Passar a receber a tela de outra pessoa. Não lança: devolve o motivo em português. */
  assistir: (sessionId: string) => Promise<{ erro: string | null }>;
  deixarDeAssistir: (sessionId: string) => Promise<void>;
  /** O teto de banda da minha tela. Diz se valeu. */
  definirQualidade: (sessionId: string, quality: ShareQuality) => Promise<boolean>;
  /** Resolução e quadros por segundo da captura. Devolve o que a fonte ficou entregando. */
  definirCaptura: (a: PerfilDeCaptura) => Promise<PerfilDeCaptura>;
  perfilDeCaptura: () => PerfilDeCaptura;
  /** A ligação com ela passa pelo computador de outra pessoa? Então a tela dela não vem. */
  viaAjuda: (parHex: string) => boolean;
}

let portaDeMalha: PortaDeMalha | null = null;
let portaDeCamera: PortaDeCamera | null = null;
let portaDeFila: PortaDeFila | null = null;
let portaDeTela: PortaDeTelaStore | null = null;

export interface VoiceState {
  channelId: string | null;
  communityId: string | null;
  /** Quem a identidade local é (§8, 1.3). */
  localId: string | null;
  stage: VoiceStage;
  motivoDaFalha: string | null;
  /** `null` enquanto há chamada. A recusada e a encerrada não voltam sozinhas. */
  semChamada: SemChamada | null;
  /** Inclui a identidade local — §18: sozinha, a grade mostra o tile dela. */
  participants: VoiceParticipant[];
  /** Grade expandida (2.3) vs. só o painel (2.3.1). */
  expanded: boolean;
  /** Chat que ficou sob a grade quando a pessoa voltou à chamada de outro lugar. */
  origemDaGrade: { destino: Destino; communityId: string | null } | null;
  /**
   * §9, 2.3.2 — o tile fixado como principal: sai da grade e ocupa a área grande, junto das telas
   * compartilhadas se houver. É da chamada, e morre com ela.
   */
  fixadoId: string | null;
  /** §17.5 — as telas compartilhadas no canal, na ordem em que começaram. */
  shares: ActiveShare[];
  /** O `sessionId` da MINHA. */
  shareSessionId: string | null;
  /** O que a minha captura está entregando, lido da trilha. */
  capturaDaTela: PerfilDeCaptura;
  /**
   * §8, 1.1 — os dois botões da barra de usuário: **preferência deste computador**, e não estado da
   * chamada. Valem fora dela, para que se possa entrar num canal já mudo.
   */
  selfMuted: boolean;
  selfDeafened: boolean;
  /** Já estava mudo ao ensurdecer: voltar a ouvir não abre o microfone dele. */
  mudoAntesDeEnsurdecer: boolean;
  /** §17.4 — a sala não me ouve agora: a vez é de outro, só fala quem administra, ou `calado`. */
  mudoImposto: boolean;
  /** Quem modera fechou o meu microfone. O botão o abre de novo; a tecla de falar, não. */
  calado: boolean;
  /** §17.5 — Modo Música. A captura é da chamada. Volume e reverb são preferências. */
  musicaAtiva: boolean;
  /** Entre o clique e o som, que pode esperar a caixa do sistema. */
  musicaPendente: boolean;
  musicaErro: string | null;
  musicaVolume: number;
  reverb: Reverb;
  ajustarReverb: (mudanca: Partial<Reverb>) => void;
  /** §16.4 — a fila do karaokê deste canal. `null` fora do modo fila, ou enquanto nada chegou. */
  fila: FilaDaSala | null;
  motivoDaFila: string | null;
  /** §16.4 — o lugar na fila que se perdeu com a chamada. Sai quando a pessoa volta à fila. */
  avisoDaFila: string | null;
  /** Havia lugar na fila antes de a chamada ser refeita. É a fila de depois que diz se ele se perdeu. */
  lugarNaFilaAntes: boolean;
  /**
   * §17.2 — entre o gesto e a imagem há o diálogo de permissão, que dura o que a pessoa quiser. O
   * ícone que os outros veem só acende depois de haver imagem.
   */
  cameraPendente: boolean;
  erroDeCamera: string | null;
  /** O microfone não abriu, ou parou no meio. A chamada segue, só ouvindo. */
  erroDeMicrofone: string | null;
  /**
   * Sobem quando há `MediaStream` novo em `live/cameraStreams` e em `live/telaStreams`: a imagem mora
   * fora do React, e é por aqui que o `<video>` fica sabendo que precisa buscá-la.
   */
  cameraSeq: number;
  telaSeq: number;

  configurarVoz: (porta: PortaDeMalha | null) => void;
  configurarCamera: (porta: PortaDeCamera | null) => void;
  configurarTela: (porta: PortaDeTelaStore | null) => void;
  configurarFila: (porta: PortaDeFila | null) => void;

  join: (channel: Channel, localId: string) => void;
  /** "Tentar de novo", e a volta sozinha depois de o núcleo reiniciar (§15.2). */
  retryJoin: () => void;
  leave: () => void;
  /** Quem está na sala, e como, segundo o núcleo. */
  aplicarRoster: (participantes: readonly QuemEstaNaSala[]) => void;
  /** Como está a ligação com UMA pessoa. `null`: ela foi fechada daqui, e não há o que guardar. */
  aplicarEstadoDoPar: (peerHex: string, estado: MeshStatus | null) => void;
  /** Passou do prazo, e não se conectou com ninguém. */
  falhouAoConectar: (motivo: string) => void;
  /** Deixei de poder estar na sala. */
  encerrada: (motivo: string, adiantaTentar?: boolean) => void;

  toggleMute: () => void;
  /** Só muda por um gesto explícito, inclusive em chamada direta. */
  acaoMicrofone: number;
  toggleDeafen: () => void;
  /** Só o botão do fone conta. Abrir o microfone também pode reativar o áudio. */
  acaoFone: number;
  /** Apertar para falar: a tecla abre o microfone, e soltá-la o fecha. */
  aplicarPTT: (pressionado: boolean) => void;
  microfoneCaiu: (motivo: string | null) => void;
  /** Silenciar outra pessoa — exige `voice_mute_others` (§10, 3.2). */
  setParticipantMuted: (identityId: string, muted: boolean) => void;
  consultarFluxos: () => MediaStream[] | null;

  toggleMusica: () => Promise<void>;
  definirMusicaVolume: (volume: number) => void;
  /** O som do computador acabou por fora: o sistema encerrou a captura. */
  musicaCaiu: () => void;

  aplicarFila: (fila: FilaDaSala) => void;
  entrarNaFila: () => Promise<void>;
  sairDaFila: () => Promise<void>;
  moderarFila: (a: ModeracaoDaFila) => Promise<void>;
  escolherNaFila: (action: EscolhaDaFila) => Promise<void>;

  toggleCamera: () => void;
  /** A câmera parou por fora: cabo puxado, outro programa, permissão retirada. */
  cameraCaiu: (motivo: string | null) => void;
  /** A imagem de alguém começou a chegar. Ela é a prova, e pode vir antes da lista que a anuncia. */
  cameraDoParChegou: (peerHex: string) => void;
  /** Há imagem de tela nova, ou uma se foi. */
  telaDoParChegou: () => void;

  setExpanded: (expanded: boolean, origem?: VoiceState["origemDaGrade"]) => void;
  alternarFixado: (identityId: string) => void;

  startShare: (a?: Partial<FonteDaTela> & { quality?: ShareQuality }) => void;
  stopShare: () => void;
  /** §17.5 — o teto de banda com que a MINHA tela sai. */
  setQuality: (quality: ShareQuality) => void;
  /** §17.5 — resolução e quadros por segundo da minha captura. */
  definirCaptura: (a: Partial<PerfilDeCaptura>) => void;
  /** §17.5 — quem assiste oculta uma tela, ou volta a recebê-la. */
  alternarVideoRecebido: (sessionId: string) => void;
  /** Quem apresenta repete a captura, com a mesma fonte; quem assiste volta a pedir a imagem. */
  retryShare: (sessionId?: string) => void;

  telaComecou: (a: { sessionId: string; presenterKey: string; channelId: string }) => void;
  /** A imagem da tela de outra pessoa começou a chegar. */
  telaChegou: (sessionId: string) => void;
  /** Quem pediu para ver a MINHA e não a recebe. */
  telaSemCaminho: (pares: readonly string[]) => void;
  telaParou: (sessionId: string) => void;
  telaMudouEspectadores: (a: { sessionId: string; viewerCount: number }) => void;
  telaMediuSaude: (viewers: readonly ShareViewerHealthDto[]) => void;
  /** Uma transmissão não subiu, ou não chega mais aqui. Sem `sessionId`, é a MINHA. */
  telaFalhou: (motivo: string, sessionId?: string) => void;
}

/* ─── Entrar ─────────────────────────────────────────────────────── */

/**
 * Sobe quando a chamada muda de dono: entrar noutro canal, tentar de novo, sair. A recusa de um canal
 * que chega com a pessoa já em outro não vale nada.
 */
let geracaoDaEntrada = 0;

/**
 * A última notícia da ligação com cada pessoa DESTA chamada, por chave em minúsculas. A ligação pode
 * abrir antes de a pessoa aparecer na lista, e o que se soube nesse intervalo não pode se perder.
 */
const estadoDosPares = new Map<string, MeshStatus>();

/**
 * Toda entrada passa por aqui: o mudo é dito ANTES de o microfone abrir, e ele já abre cortado. Com
 * "Apertar para falar" entra-se sempre calado: a preferência guardada fica aberta se o aplicativo
 * fechou com a tecla apertada.
 *
 * `inicio` vai num `set` só com quem entra: `live/sons.ts` toma o `participants` seguinte pela lista
 * da sala, e um segundo `set` daqui passaria por ela.
 */
function entrarNaMalha(
  a: { communityId: string; channelId: string; localId: string },
  inicio: Partial<VoiceState>,
): Promise<void> | undefined {
  const { selfMuted, selfDeafened } = useVoiceStore.getState();
  const mudo = selfMuted || useSettingsStore.getState().pttAtivo;
  useVoiceStore.setState({
    ...inicio,
    selfMuted: mudo,
    mudoImposto: false,
    calado: false,
    participants: [
      ...(inicio.participants ?? []),
      {
        identityId: a.localId,
        speaking: false,
        muted: mudo,
        deafened: selfDeafened,
        cameraOn: false,
        sharingScreen: false,
        connectionToMe: "ok",
      },
    ],
  });
  // Só abra o microfone depois de largar a chamada anterior (live/vozDaSala.ts).
  if (mudo) portaDeMalha?.definirMudo(true);
  return portaDeMalha?.entrar(a);
}

/** O que se diz de uma entrada que não aconteceu, pelo código de quem a recusou (§20.1). */
export function motivoDaEntrada(e: unknown): string {
  return fraseDaEntrada(codigoDoErro(e));
}
function fraseDaEntrada(codigo: string): string {
  switch (codigo) {
    case "E_PERMISSION_DENIED":
      return "Você não tem permissão para falar neste canal.";
    case "E_CHANNEL_NOT_VOICE":
      return "Este canal não é de voz.";
    case "E_CHANNEL_NOT_FOUND":
      return "Este canal não existe mais.";
    case "E_COMMUNITY_ENDED":
      return "Esta comunidade foi encerrada.";
    case "E_CHANNEL_FULL":
      return "O canal está cheio.";
    case "E_TIMED_OUT":
      return "Você está em timeout e só pode entrar na chamada quando ele acabar.";
    case "E_BANNED":
      return motivoDaRecusa("E_BANNED");
    case "E_NOT_MEMBER":
      return "Você não é mais membro desta comunidade.";
    case "E_NOT_FOUND":
      return "Esta comunidade não está mais neste computador.";
    case "E_NOT_READY":
      return "A comunidade ainda está abrindo neste computador. Tente de novo em instantes.";
    default:
      return "Não foi possível conectar à chamada de voz.";
  }
}

/** O que se diz de uma chamada que acabou com a pessoa dentro. Os códigos são os mesmos da entrada. */
export function motivoDoFim(codigo: string | undefined): string {
  switch (codigo) {
    case "E_VOICE_DISCONNECTED":
      return "A moderação desconectou você da chamada.";
    case "E_CHANNEL_NOT_FOUND":
      return "O canal desta chamada foi excluído.";
    case "E_TIMED_OUT":
      return "Você recebeu um timeout e saiu da chamada. Dá para voltar quando ele acabar.";
    case "E_PERMISSION_DENIED":
      return "Você não tem mais permissão para falar neste canal.";
    case "E_COMMUNITY_ENDED":
    case "E_CHANNEL_FULL":
    case "E_BANNED":
    case "E_NOT_MEMBER":
      return fraseDaEntrada(codigo);
    default:
      return "A chamada de voz foi encerrada.";
  }
}

/** Uma regra não deixou entrar. O resto é defeito: a resposta não veio. */
const RECUSAS_DA_ENTRADA = new Set([
  "E_PERMISSION_DENIED",
  "E_CHANNEL_NOT_VOICE",
  "E_CHANNEL_NOT_FOUND",
  "E_COMMUNITY_ENDED",
  "E_CHANNEL_FULL",
  "E_TIMED_OUT",
  "E_BANNED",
  "E_NOT_MEMBER",
  "E_NOT_FOUND",
]);

/**
 * A entrada que não aconteceu (§11 B7). Contra uma recusa, só adianta insistir com o canal cheio:
 * alguém pode sair a qualquer momento.
 *
 * Recusada uma troca de canal, o núcleo deixa a pessoa na sala anterior, e aquela chamada já foi
 * fechada nesta tela. Sem a saída, ela ficava na lista de lá, muda para todos.
 */
function entradaFalhou(e: unknown): void {
  const codigo = codigoDoErro(e);
  const recusada = RECUSAS_DA_ENTRADA.has(codigo);
  void portaDeMalha?.sair().catch(() => undefined);
  // A câmera pode ter sido ligada enquanto a resposta não vinha.
  soltarImagem();
  useVoiceStore.setState({
    stage: "failed",
    motivoDaFalha: fraseDaEntrada(codigo),
    semChamada: {
      por: recusada ? "recusa" : "falha",
      adiantaTentar: !recusada || codigo === "E_CHANNEL_FULL",
    },
    participants: [],
    cameraPendente: false,
  });
}

/* ─── O meu microfone ────────────────────────────────────────────── */

/**
 * Daqui não sai nada: fechei o microfone, ou não há nenhum aberto. Com música não se está calado: o mudo fecha só a voz.
 * Os outros precisam saber: para eles, um silêncio sem explicação é uma ligação que parou.
 */
const semSom = (s: Pick<VoiceState, "selfMuted" | "erroDeMicrofone" | "musicaAtiva">): boolean =>
  (s.selfMuted || s.erroDeMicrofone !== null) && !s.musicaAtiva;

/** Conta isso a eles. Abrir desfaz também o silêncio de quem modera, e por isso, calada, só o botão (`reabre`) abre. */
function contarMudo(junto: DeMim = {}, reabre = false): void {
  const s = useVoiceStore.getState();
  const muted = semSom(s);
  portaDeMalha?.mudarSelf({ ...junto, ...(muted || reabre || !s.calado ? { muted } : {}) });
}

/** O que a sala sabe de mim não é o que vale aqui: um aviso se perdeu, e os outros estão vendo errado. */
function recontar(meu: QuemEstaNaSala): void {
  const s = useVoiceStore.getState();
  const cameraOn = s.participants.find((p) => p.identityId === s.localId)?.cameraOn;
  const junto: DeMim = {
    ...(meu.deafened !== undefined && meu.deafened !== s.selfDeafened ? { deafened: s.selfDeafened } : {}),
    ...(meu.cameraOn !== undefined && meu.cameraOn !== cameraOn ? { cameraOn } : {}),
  };
  // Com a sala me calando, o que ela diz do meu mudo é dela, e não o que contei.
  const mudo = meu.muted !== undefined && !s.mudoImposto && meu.muted !== semSom(s);
  if (mudo || Object.keys(junto).length > 0) contarMudo(junto);
}

/**
 * O mudo do PRÓPRIO microfone. São três coisas: refletir no estado, contar aos outros (que veem o
 * ícone) e fechar o som, sem o que ele continuaria saindo. O estado muda primeiro: quem aplica a
 * saída de áudio lê a store.
 */
function definirMudoProprio(mudo: boolean, peloBotao = false): void {
  const s = useVoiceStore.getState();
  // Abrir o microfone sem ouvir ninguém não faz sentido: sair do mudo também tira do ensurdecido.
  const saiDoSurdo = !mudo && s.selfDeafened;
  useVoiceStore.setState({
    selfMuted: mudo,
    selfDeafened: mudo ? s.selfDeafened : false,
    participants: s.participants.map((p) =>
      p.identityId === s.localId
        ? { ...p, muted: mudo || s.mudoImposto, deafened: mudo ? p.deafened : false, speaking: false }
        : p,
    ),
  });
  contarMudo({ ...(mudo ? { speaking: false } : {}), ...(saiDoSurdo ? { deafened: false } : {}) }, peloBotao && !mudo);
  portaDeMalha?.definirMudo(mudo);
  if (saiDoSurdo) portaDeMalha?.definirSurdo(false);
}

/**
 * Qual dos pedidos de câmera, e qual dos de música, é o corrente. O de uma chamada que acabou ainda responde, quando o
 * sistema termina de abrir o dispositivo ou a pessoa fecha a caixa dele.
 */
let pedidoDeCamera = 0;
let pedidoDeMusica = 0;

/** Ao parar o som do computador, a sala volta a ouvir só o que sai do microfone. */
function musicaParou(): void {
  useVoiceStore.setState({ musicaAtiva: false, musicaPendente: false, musicaErro: null });
  if (semSom(useVoiceStore.getState())) contarMudo();
}

/** Uma captura pertence a uma única vez, mesmo que a pessoa volte logo ao palco. */
function encerrarMusicaDaVez() {
  const estado = useVoiceStore.getState();
  if (!estado.musicaAtiva && !estado.musicaPendente) {
    if (estado.musicaErro) useVoiceStore.setState({ musicaErro: null });
    return;
  }
  pedidoDeMusica++;
  void portaDeMalha?.definirMusica(false).catch(() => undefined);
  musicaParou();
}

function motivoDaMusica(erro: FalhaDaMusica | undefined): string | null {
  switch (erro) {
    case "indisponivel":
      return "O sistema não consegue separar o som dos outros aplicativos da chamada.";
    case "negado":
      return "Seu cargo não tem permissão para transmitir música nesta chamada.";
    case "sem-chamada":
      return "A chamada ainda não está pronta. Tente de novo quando ela conectar.";
    case "cancelada":
      return null;
    case "recusada":
      return "Não foi possível capturar o som do computador. Tente de novo.";
    case "sem-som":
      return "A captura começou sem som: o sistema não entregou o áudio do computador.";
    case "sem-mistura":
      return "Não foi possível misturar a música com a sua voz nesta chamada.";
    default:
      return "Não foi possível ligar o Modo Música.";
  }
}

/* ─── A fila do karaokê ──────────────────────────────────────────── */

/** §16.4 — o que a fila diz a quem tinha lugar nela e o perdeu com a queda. */
export const AVISO_DE_LUGAR_PERDIDO =
  "Você perdeu o seu lugar na fila quando a chamada caiu. Entre de novo para pedir a vez.";

/** Esta pessoa está na fila, com a vez ou esperando. */
function estouNaFila(fila: FilaDaSala | null, localId: string | null): boolean {
  if (fila === null || localId === null) return false;
  const eu = localId.toLowerCase();
  return fila.turn?.keyHex.toLowerCase() === eu || fila.items.some((i) => i.keyHex.toLowerCase() === eu);
}

/* ─── As telas compartilhadas ────────────────────────────────────── */

const PRAZO_DA_IMAGEM_MS = 10_000;
const prazosDeTela = new Map<string, ReturnType<typeof setTimeout>>();

/** O que se diz a quem assiste quando a tela não tem como chegar até aqui. */
const TELA_NAO_VEM_POR_AJUDA =
  "Esta tela não chega até você: a ligação de vocês passa pelo computador de outra pessoa, e por ali só vão a voz e a câmera.";

/**
 * O prazo da imagem de quem assiste: sem ele, "Preparando compartilhamento…" ficaria na tela para
 * sempre. Estourar não é falha na primeira vez: `share.started` sai antes de a pessoa escolher o que
 * mostrar, e ela leva o tempo que quiser. Quem já viu esta imagem e a pediu de volta sabe que ela
 * existe, e aí o silêncio é falha.
 */
export function agendarTimeoutDeInicio(sessionId: string): void {
  cancelarTimeoutDeInicio(sessionId);
  prazosDeTela.set(
    sessionId,
    setTimeout(() => {
      prazosDeTela.delete(sessionId);
      prazoDaImagemEstourou(sessionId);
    }, PRAZO_DA_IMAGEM_MS),
  );
}

function prazoDaImagemEstourou(sessionId: string): void {
  const tela = useVoiceStore.getState().shares.find((s) => s.sessionId === sessionId && s.phase === "starting");
  if (tela === undefined) return;
  const ajuda = portaDeTela?.viaAjuda(tela.presenterId) === true;
  if (tela.chegou === true) {
    useVoiceStore
      .getState()
      .telaFalhou(ajuda ? TELA_NAO_VEM_POR_AJUDA : "A transmissão demorou muito para responder.", sessionId);
    return;
  }
  const espera = ajuda
    ? TELA_NAO_VEM_POR_AJUDA
    : "A imagem ainda não chegou. Quem compartilha pode estar escolhendo o que mostrar.";
  useVoiceStore.setState((s) => ({
    shares: comTela(s.shares, sessionId, (t) => ({ ...t, espera })),
    // Por esse caminho a imagem não vem, e é ela que abriria a grade: sem isto a pessoa não saberia
    // que há uma tela no ar que ela não vê.
    expanded: s.expanded || ajuda,
  }));
}

export function cancelarTimeoutDeInicio(sessionId: string): void {
  clearTimeout(prazosDeTela.get(sessionId));
  prazosDeTela.delete(sessionId);
}

export function limparTodosTimeoutsDeTela(): void {
  for (const sessionId of [...prazosDeTela.keys()]) cancelarTimeoutDeInicio(sessionId);
}

/** O último pedido de transmissão, que é o que "Tentar de novo" repete: a MESMA fonte, e não outra do tipo. */
let ultimoPedidoDeTela: FonteDaTela = { kind: "screen", sourceId: null, audio: false };

/**
 * Qual das minhas tentativas de transmitir é a corrente. Começar e parar a avançam: o desfecho de uma
 * anterior chega quando a caixa do sistema dela fecha, e não vale nada.
 */
let tentativaDeTela = 0;

const CAPTURA_LIVRE: PerfilDeCaptura = { height: null, frameRate: null };

/** A que ESTA pessoa apresenta, se houver: com várias no canal, é a que tem a minha chave. */
function minhaTela(shares: readonly ActiveShare[], localId: string | null): ActiveShare | undefined {
  if (localId === null) return undefined;
  const eu = localId.toLowerCase();
  return shares.find((s) => s.presenterId.toLowerCase() === eu);
}

/**
 * A minha tela está no ar **ou começando**. É o que o botão precisa saber: só com o que a sala diz,
 * ele oferecia "Compartilhar tela" com a caixa do sistema aberta. A que falhou não conta.
 */
export function minhaTelaEmCurso(s: Pick<VoiceState, "shares" | "localId" | "participants">): boolean {
  const minha = minhaTela(s.shares, s.localId);
  if (minha !== undefined) return minha.phase !== "failed";
  return s.participants.some((p) => p.identityId === s.localId && p.sharingScreen);
}

/** Troca UMA transmissão da lista, deixando as outras intactas. */
function comTela(
  shares: readonly ActiveShare[],
  sessionId: string,
  patch: (s: ActiveShare) => ActiveShare,
): ActiveShare[] {
  return shares.map((s) => (s.sessionId === sessionId ? patch(s) : s));
}

/** Pede a imagem de outra pessoa. Quem pede espera, com prazo, e a recusa aparece naquela tela. */
function pedirImagem(sessionId: string): void {
  const atual = useVoiceStore.getState().shares.find((t) => t.sessionId === sessionId);
  if (!atual) return;
  const tentativa = (atual.pedido ?? 0) + 1;
  agendarTimeoutDeInicio(sessionId);
  useVoiceStore.setState((s) => ({
    shares: comTela(s.shares, sessionId, (t) => ({
      ...t,
      oculto: false,
      pedido: tentativa,
      semBanda: false,
      phase: "starting",
      espera: null,
      motivoDaFalha: null,
    })),
  }));
  const falhou = (motivo: string): void => {
    const s = useVoiceStore.getState();
    if (s.shares.some(t => t.sessionId === sessionId && !t.oculto && t.pedido === tentativa && t.phase === "starting")) {
      s.telaFalhou(motivo, sessionId);
    }
  };
  void portaDeTela
    ?.assistir(sessionId)
    .then(({ erro }) => {
      if (erro !== null) falhou(erro);
    })
    .catch(() => falhou("Não foi possível entrar na transmissão."));
}

/* ─── Store ──────────────────────────────────────────────────────── */

/** O que nasce limpo em toda entrada: nada do que se mostrava na chamada anterior vale nesta. */
const SEM_MIDIA = {
  cameraPendente: false,
  erroDeCamera: null,
  erroDeMicrofone: null,
  musicaAtiva: false,
  musicaPendente: false,
  musicaErro: null,
  shares: [],
  shareSessionId: null,
  capturaDaTela: CAPTURA_LIVRE,
  fila: null,
  motivoDaFila: null,
  avisoDaFila: null,
} satisfies Partial<VoiceState>;

const IDLE = {
  ...SEM_MIDIA,
  channelId: null,
  communityId: null,
  localId: null,
  stage: "connecting",
  motivoDaFalha: null,
  semChamada: null,
  participants: [],
  expanded: false,
  origemDaGrade: null,
  fixadoId: null,
  mudoImposto: false,
  calado: false,
  lugarNaFilaAntes: false,
  cameraSeq: 0,
  telaSeq: 0,
} satisfies Partial<VoiceState>;

/** A câmera e a tela são dispositivos deste computador: fechar a chamada não os apaga sozinho. */
function soltarImagem(): void {
  void portaDeCamera?.desligar().catch(() => undefined);
  void portaDeTela?.parar().catch(() => undefined);
  limparTodosTimeoutsDeTela();
}

export const useVoiceStore = create<VoiceState>()(
  persist(
    (set, get) => ({
      ...IDLE,
      // Fora do `IDLE` de propósito: a preferência de áudio não é da chamada que acabou.
      selfMuted: false,
      selfDeafened: false,
      mudoAntesDeEnsurdecer: false,
      musicaVolume: 100,
      reverb: SEM_REVERB,
      ajustarReverb: (mudanca) => {
        const reverb = { ...get().reverb, ...mudanca };
        reverb.intensidade = Math.min(100, limitarVolume(reverb.intensidade));
        set({ reverb });
        portaDeMalha?.definirReverb?.(reverb);
      },

      configurarVoz: (porta) => {
        portaDeMalha = porta;
      },
      configurarCamera: (porta) => {
        portaDeCamera = porta;
      },
      configurarTela: (porta) => {
        portaDeTela = porta;
      },
      configurarFila: (porta) => {
        portaDeFila = porta;
      },

      /* ── Entrar e sair ── */

      join: (channel, localId) => {
        const minha = ++geracaoDaEntrada;
        estadoDosPares.clear();
        const eu = localId.toLowerCase();
        // Quem já está lá aparece na hora, como a lista de canais o mostrava; a da sala vem logo atrás.
        const outros = (channel.voiceParticipantIds ?? []).filter((id) => id.toLowerCase() !== eu);
        soltarImagem();
        void entrarNaMalha(
          { communityId: channel.communityId, channelId: channel.id, localId },
          {
            ...IDLE,
            channelId: channel.id,
            communityId: channel.communityId,
            localId,
            participants: outros.map((identityId) => ({
              identityId,
              speaking: false,
              muted: false,
              deafened: false,
              cameraOn: false,
              sharingScreen: false,
              connectionToMe: "ok",
            })),
            // Entrar mostra a grade (§9, 2.3), por cima do canal de texto que continua aberto (§4).
            expanded: true,
          },
        )?.catch((e) => {
          if (minha === geracaoDaEntrada) entradaFalhou(e);
        });
      },

      retryJoin: () => {
        const { channelId, communityId, localId, cameraSeq, telaSeq, lugarNaFilaAntes, fila } = get();
        if (channelId === null || communityId === null || localId === null) return;
        const minha = ++geracaoDaEntrada;
        estadoDosPares.clear();
        /*
         * A chamada refeita nasce sem câmera, sem tela e sem música, e a tela precisa dizer isso.
         * Religá-las é gesto de quem está na chamada: pediria as permissões do sistema de novo. A
         * lista de pessoas também recomeça, só com quem está voltando.
         */
        soltarImagem();
        void entrarNaMalha(
          { communityId, channelId, localId },
          {
            ...SEM_MIDIA,
            stage: "connecting",
            motivoDaFalha: null,
            semChamada: null,
            cameraSeq: cameraSeq + 1,
            telaSeq: telaSeq + 1,
            lugarNaFilaAntes: lugarNaFilaAntes || estouNaFila(fila, localId),
          },
        )?.catch((e) => {
          if (minha === geracaoDaEntrada) entradaFalhou(e);
        });
      },

      leave: () => {
        geracaoDaEntrada++;
        estadoDosPares.clear();
        soltarImagem();
        void portaDeMalha?.sair().catch(() => undefined);
        set(IDLE);
      },

      aplicarRoster: (participantes) => {
        // Sem chamada, a lista é da sala de antes: aplicada, ela povoaria a que recusou a pessoa.
        if (get().semChamada !== null) return;
        const euHex = get().localId?.toLowerCase();
        const meu = participantes.find((p) => p.keyHex.toLowerCase() === euHex);
        if (meu?.plateia && meu.semVez) encerrarMusicaDaVez();
        // A lista do núcleo traz a permissão da plateia só no karaokê, inclusive para quem canta.
        if (meu && !meu.plateia && get().fila) {
          encerrarMusicaDaVez();
          set({ fila: null, avisoDaFila: null, motivoDaFila: null });
        }
        const restricaoDaSala = meu?.semVez === true &&
          !!useCommunityStore.getState().remote.communities[get().communityId ?? ""]?.room;
        const calado = meu?.calado === true || restricaoDaSala;
        const meCalaram = calado && !get().calado;
        set((state) => {
          const mudoImposto = calado || meu?.semVez === true;
          // Quem sumiu há pouco não conta: não há com quem conectar, nem com quem ter falhado.
          const sozinho = meu !== undefined && participantes.every((p) => p === meu || p.semSinal === true);
          const fixado = state.fixadoId?.toLowerCase();
          return {
            calado,
            mudoImposto,
            // Quem estava fixado saiu: a área grande não fica reservada a ninguém.
            fixadoId: participantes.some((p) => p.keyHex.toLowerCase() === fixado) ? state.fixadoId : null,
            stage: sozinho ? "connected" : state.stage,
            motivoDaFalha: sozinho ? null : state.motivoDaFalha,
            participants: participantes.map((p): VoiceParticipant => {
              const id = p.keyHex.toLowerCase();
              const anterior = state.participants.find((x) => x.identityId.toLowerCase() === id);
              if (id === euHex) {
                // Da minha linha, a sala só decide se me ouve. O resto é deste computador, e o que
                // ele contou pode ainda estar a caminho: lido de volta, apagaria a própria câmera.
                const muted = state.selfMuted || mudoImposto;
                return {
                  identityId: p.keyHex,
                  speaking: !muted && p.speaking === true,
                  muted,
                  deafened: state.selfDeafened,
                  cameraOn: anterior?.cameraOn ?? false,
                  sharingScreen: p.sharing === true,
                  connectionToMe: "ok",
                };
              }
              return {
                identityId: p.keyHex,
                speaking: p.muted !== true && p.speaking === true,
                muted: p.muted === true,
                deafened: p.deafened === true,
                cameraOn: p.cameraOn === true,
                sharingScreen: p.sharing === true,
                semVez: p.semVez === true,
                semSinal: p.semSinal === true,
                // A sala não sabe como ESTE computador se liga a cada pessoa.
                connectionToMe:
                  anterior?.connectionToMe ??
                  estadoDosPares.get(id) ??
                  (portaDeMalha === null ? "ok" : "connecting"),
              };
            }),
          };
        });
        portaDeMalha?.definirMudoImpositivo(get().mudoImposto);
        // A liderança só devolve a permissão. Abrir a captura exige uma decisão local.
        if (restricaoDaSala && !get().selfMuted) definirMudoProprio(true);
        if (meu !== undefined) recontar(meu);
        if (meCalaram) {
          useToastStore
            .getState()
            .showToast("Quem modera a chamada fechou o seu microfone. Para voltar a falar, ative-o de novo.", "warning");
        }
      },

      aplicarEstadoDoPar: (peerHex, estado) => {
        const par = peerHex.toLowerCase();
        if (estado === null) {
          estadoDosPares.delete(par);
          return;
        }
        estadoDosPares.set(par, estado);
        set((state) => {
          // Uma ligação que seja, e a chamada está de pé, mesmo depois de o prazo ter vencido. A
          // falha com outra pessoa aparece no tile dela (§9, 2.3).
          const depe = estado === "ok" && state.semChamada === null;
          return {
            stage: depe ? "connected" : state.stage,
            motivoDaFalha: depe ? null : state.motivoDaFalha,
            participants: state.participants.map((p) =>
              p.identityId.toLowerCase() === par ? { ...p, connectionToMe: estado } : p,
            ),
          };
        });
      },

      falhouAoConectar: (motivo) => {
        if (get().semChamada === null) set({ stage: "failed", motivoDaFalha: motivo });
      },

      encerrada: (motivo, adiantaTentar = false) => {
        // Já não há chamada a encerrar, e a explicação que está na tela é a dela.
        if (get().channelId === null || get().semChamada !== null) return;
        geracaoDaEntrada++;
        estadoDosPares.clear();
        soltarImagem();
        void portaDeMalha?.sair().catch(() => undefined);
        // A chamada acaba, e a tela dela fica para dizer por quê: sumir sem explicação é o que não pode.
        set((state) => ({
          ...IDLE,
          channelId: state.channelId,
          communityId: state.communityId,
          localId: state.localId,
          expanded: state.expanded,
          stage: "failed",
          motivoDaFalha: motivo,
          semChamada: { por: "encerramento", adiantaTentar },
        }));
      },

      /* ── O meu microfone, e o que eu ouço ── */

      acaoMicrofone: 0,
      toggleMute: () => {
        const { communityId, localId } = get();
        if (communityId && localId && (useCommunityStore.getState().remote.communities[communityId]?.room?.mutedVoice.includes(localId))) {
          useToastStore.getState().showToast("A liderança da sala silenciou seu microfone.", "warning");
          return;
        }
        const { participants, selfMuted } = get();
        const eu = participants.find((p) => p.identityId === localId);
        // Fora da chamada não há linha minha: quem responde é a preferência.
        definirMudoProprio(!(eu?.muted ?? selfMuted), true);
        set((s) => ({ acaoMicrofone: s.acaoMicrofone + 1 }));
      },

      acaoFone: 0,
      /** Ensurdecer cala a saída de cada pessoa e, por convenção do gênero, também o próprio microfone. */
      toggleDeafen: () => {
        const eu = get().participants.find((p) => p.identityId === get().localId);
        const surdo = !(eu?.deafened ?? get().selfDeafened);
        // Voltar a ouvir devolve o microfone como ele estava: quem já estava mudo continua, e com
        // "Apertar para falar" ele só abre com a tecla.
        const mudo = surdo || get().mudoAntesDeEnsurdecer || useSettingsStore.getState().pttAtivo;
        set((state) => ({
          acaoFone: state.acaoFone + 1,
          selfDeafened: surdo,
          selfMuted: mudo,
          mudoAntesDeEnsurdecer: surdo && state.selfMuted,
          participants: state.participants.map((p) =>
            p.identityId === state.localId
              ? { ...p, deafened: surdo, muted: mudo || state.mudoImposto, speaking: false }
              : p,
          ),
        }));
        contarMudo({ deafened: surdo });
        portaDeMalha?.definirMudo(mudo);
        portaDeMalha?.definirSurdo(surdo);
      },

      aplicarPTT: (pressionado) => {
        // A tecla manda no mudo PRÓPRIO, e não no que a sala impõe: fora da vez no karaokê, soltá-la
        // precisa fechar o microfone do mesmo jeito, senão a vez chega com ele aberto.
        if (get().selfMuted === pressionado) definirMudoProprio(!pressionado);
      },

      microfoneCaiu: (motivo) => {
        const antes = semSom(get());
        set({ erroDeMicrofone: motivo });
        if (semSom(get()) !== antes) contarMudo();
      },

      setParticipantMuted: (identityId, muted) => {
        if (!muted || identityId.toLowerCase() === get().localId?.toLowerCase()) return;
        const alvo = identityId.toLowerCase();
        const comMudo = (mudo: boolean): void => {
          set((state) => ({
            participants: state.participants.map((p) =>
              p.identityId.toLowerCase() === alvo ? { ...p, muted: mudo, speaking: mudo ? false : p.speaking } : p,
            ),
          }));
        };
        const antes = get().participants.find((p) => p.identityId.toLowerCase() === alvo)?.muted;
        if (antes === undefined) return;
        // O ícone responde ao clique. Quem fecha o microfone é o computador da pessoa, e o que vale
        // volta na lista da sala; se ele não respondeu, nada mudou, e a tela volta ao que era.
        comMudo(muted);
        void portaDeMalha?.mutarParticipante(identityId, muted).catch((e: unknown) => {
          comMudo(antes);
          useToastStore
            .getState()
            .showToast(
              codigoDoErro(e) === "E_PERMISSION_DENIED"
                ? "Seu cargo não tem permissão para silenciar esta pessoa."
                : "O computador desta pessoa não respondeu. Tente de novo.",
              "error",
            );
        });
      },

      consultarFluxos: () => portaDeMalha?.fluxosParaGravacao() ?? null,

      /* ── Modo Música (§17.5) ── */

      /** O estado muda DEPOIS do desfecho: a captura pode ser recusada, e o ícone não pode mentir. */
      toggleMusica: async () => {
        // Um pedido por vez: dois cliques abririam duas capturas, e a recusa da segunda apagaria a
        // música que a primeira ligou.
        if (get().musicaPendente) return;
        if (get().musicaAtiva) {
          const pedido = ++pedidoDeMusica;
          await portaDeMalha?.definirMusica(false);
          if (pedido === pedidoDeMusica && get().musicaAtiva) musicaParou();
          return;
        }
        const { fila, localId, channelId } = get();
        const karaoke = fila !== null || useCommunityStore.getState().remote.channels[channelId ?? ""]?.speechMode === "queue";
        if (karaoke && fila?.turn?.keyHex !== localId) return;
        const minha = ++pedidoDeMusica;
        set({ musicaPendente: true, musicaErro: null });
        portaDeMalha?.definirReverb?.(get().reverb);
        portaDeMalha?.definirVolumeMusica(get().musicaVolume);
        const r = await portaDeMalha?.definirMusica(true, () => minha === pedidoDeMusica).catch(() => ({ erro: "recusada" as const }));
        // A chamada que pediu acabou, e quem espera agora, se alguém espera, é outra.
        if (minha !== pedidoDeMusica || !get().musicaPendente) return;
        if (r === undefined || r.erro !== null) {
          set({ musicaPendente: false, musicaErro: motivoDaMusica(r?.erro ?? undefined) });
          return;
        }
        set({ musicaAtiva: true, musicaPendente: false, musicaErro: null });
        // Quem já estava mudo tinha contado isso aos outros, e com música não está calado.
        if (get().selfMuted || get().erroDeMicrofone !== null) contarMudo();
      },

      musicaCaiu: () => {
        if (!get().musicaAtiva && !get().musicaPendente) return;
        void portaDeMalha?.definirMusica(false).catch(() => undefined);
        musicaParou();
        set({ musicaErro: "A música parou: o sistema encerrou a captura do som." });
      },

      definirMusicaVolume: (volume) => {
        set({ musicaVolume: limitarVolume(volume) });
        portaDeMalha?.definirVolumeMusica(get().musicaVolume);
      },

      /* ── A fila do karaokê (§16.4) ── */

      aplicarFila: (fila) => {
        if (fila.channelId !== get().channelId) return;
        const { localId, fila: anterior } = get();
        if (fila.turn?.keyHex !== localId || anterior?.turn?.keyHex !== localId) encerrarMusicaDaVez();
        const st = get();
        const estou = estouNaFila(fila, st.localId);
        set({
          fila,
          motivoDaFila: null,
          // Quem está nela não perdeu nada; quem tinha lugar antes da queda e não está, perdeu.
          avisoDaFila: estou ? null : st.lugarNaFilaAntes ? AVISO_DE_LUGAR_PERDIDO : st.avisoDaFila,
          lugarNaFilaAntes: false,
        });
        // O turno autoriza transmitir. A escolha de abrir o microfone continua no perfil.
        if (fila.items[0]?.keyHex === st.localId && !fila.paused &&
            (st.fila?.items.some((item, i) => i > 0 && item.keyHex === st.localId) || st.fila?.paused)) {
          useToastStore.getState().showToast("Você é a próxima pessoa a cantar.", "info");
        }
        const minhaVezChegou =
          fila.turn !== null && fila.turn.keyHex === st.localId && st.fila?.turn?.keyHex !== st.localId;
        if (minhaVezChegou && !st.expanded) {
          const semVoz = st.selfMuted && !st.musicaAtiva;
          useToastStore
            .getState()
            .showToast(
              semVoz ? "É a sua vez no karaokê. Ative o microfone para cantar."
                : st.selfMuted ? "É a sua vez no karaokê. A música está tocando."
                : "É a sua vez no karaokê. Seu microfone está aberto.",
              "warning",
            );
        }
      },

      entrarNaFila: async () => {
        const { communityId, channelId } = get();
        if (communityId === null || channelId === null) return;
        const geracao = geracaoDaEntrada;
        try {
          await portaDeFila?.entrar({ communityId, channelId });
        } catch (e) {
          if (geracao !== geracaoDaEntrada) return;
          const code = codigoDoErro(e);
          set({
            motivoDaFila:
              code === "E_QUEUE_CLOSED"
                ? "A fila está fechada."
                : code === "E_SESSION_GONE"
                  ? "Entre na chamada para entrar na fila."
                  : code === "E_UNKNOWN_COMMAND"
                    ? motivoDaRecusa(code)
                    : "Não foi possível entrar na fila agora.",
          });
        }
      },

      sairDaFila: async () => {
        const { communityId, channelId } = get();
        if (communityId === null || channelId === null) return;
        const geracao = geracaoDaEntrada;
        try {
          await portaDeFila?.sair({ communityId, channelId });
        } catch {
          if (geracao !== geracaoDaEntrada) return;
          set({ motivoDaFila: "Não foi possível sair da fila agora." });
        }
      },

      escolherNaFila: async (action) => {
        const { communityId, channelId } = get();
        if (!communityId || !channelId) return;
        const geracao = geracaoDaEntrada;
        try {
          await portaDeFila?.escolher({ communityId, channelId, action });
        } catch {
          if (geracao === geracaoDaEntrada) set({ motivoDaFila: "Não foi possível atualizar seu lugar na fila." });
        }
      },

      moderarFila: async (acao) => {
        const { communityId, channelId } = get();
        if (communityId === null || channelId === null) return;
        const geracao = geracaoDaEntrada;
        try {
          await portaDeFila?.moderar({ communityId, channelId, ...acao });
          if (geracao === geracaoDaEntrada) set({ motivoDaFila: null });
        } catch (e) {
          if (geracao !== geracaoDaEntrada) return;
          set({
            motivoDaFila:
              codigoDoErro(e) === "E_PERMISSION_DENIED"
                ? "Só quem pode moderar a voz comanda a fila."
                : "Não foi possível comandar a fila agora.",
          });
        }
      },

      /* ── A minha câmera (§17.2) ── */

      /**
       * Ligar e desligar não são simétricos. **Desligar** é meu e não falha. **Ligar** pode ser negado
       * pelo sistema, e por isso o ícone só acende depois de haver imagem.
       */
      toggleCamera: () => {
        const state = get();
        // Dois cliques com o diálogo de permissão aberto abririam duas capturas.
        if (state.cameraPendente) return;
        const eu = state.participants.find((p) => p.identityId === state.localId);
        const comCamera = (cameraOn: boolean): void => {
          set((s) => ({
            cameraPendente: false,
            erroDeCamera: null,
            cameraSeq: s.cameraSeq + 1,
            participants: s.participants.map((p) => (p.identityId === s.localId ? { ...p, cameraOn } : p)),
          }));
        };
        if (eu?.cameraOn === true) {
          comCamera(false);
          portaDeMalha?.mudarSelf({ cameraOn: false });
          void portaDeCamera?.desligar().catch(() => undefined);
          return;
        }
        const minha = ++pedidoDeCamera;
        set({ cameraPendente: true, erroDeCamera: null });
        void portaDeCamera
          ?.ligar()
          .catch(() => ({ erro: "Não foi possível ligar a câmera." }))
          .then(({ erro }) => {
            // A chamada que a pediu acabou, e quem a encerrou já a desligou. Quem espera agora, se alguém
            // espera, é outra.
            if (minha !== pedidoDeCamera || !get().cameraPendente) return;
            if (erro !== null) {
              set({ cameraPendente: false, erroDeCamera: erro });
              return;
            }
            comCamera(true);
            // Depois da imagem, nunca antes: é isto que acende o ícone dos outros.
            portaDeMalha?.mudarSelf({ cameraOn: true });
          });
      },

      cameraCaiu: (motivo) =>
        set((state) => ({
          cameraPendente: false,
          erroDeCamera: motivo,
          cameraSeq: state.cameraSeq + 1,
          participants: state.participants.map((p) =>
            p.identityId === state.localId ? { ...p, cameraOn: false } : p,
          ),
        })),

      cameraDoParChegou: (peerHex) =>
        set((state) => ({
          cameraSeq: state.cameraSeq + 1,
          participants: state.participants.map((p) =>
            p.identityId.toLowerCase() === peerHex.toLowerCase() ? { ...p, cameraOn: true } : p,
          ),
        })),

      telaDoParChegou: () => set((state) => ({ telaSeq: state.telaSeq + 1 })),

      /* ── A grade ── */

      setExpanded: (expanded, origem = get().origemDaGrade) => {
        // §11 B7 — quem pediu para entrar já leu por que não entrou, e não há chamada para levar ao
        // painel. O encerramento, que chega sem ninguém pedir, espera lá até ser fechado.
        const por = get().semChamada?.por;
        if (!expanded && (por === "recusa" || por === "falha")) get().leave();
        else set({ expanded, origemDaGrade: expanded ? origem : null });
      },

      /** Fixar também abre a grade: recolhida, não há área grande a ocupar. */
      alternarFixado: (identityId) =>
        set((state) =>
          state.fixadoId === identityId ? { fixadoId: null } : { fixadoId: identityId, expanded: true },
        ),

      /* ── A minha tela (§17.5) ── */

      /** Quem tira de `starting` é a captura de verdade, e não um temporizador. */
      startShare: (a) => {
        const state = get();
        if (!state.channelId || !state.communityId || !state.localId) return;
        // O canal aceita várias; o que não se repete é a MINHA, que a captura deste computador é uma só.
        const minha = minhaTela(state.shares, state.localId);
        // A que falhou não ocupa a vez: é o cartão do erro, sem captura por trás.
        if (minha?.phase === "failed") {
          get().stopShare();
          get().startShare(a);
          return;
        }
        if (minha !== undefined) return;
        const quality = a?.quality ?? "balanced";
        const tentativa = ++tentativaDeTela;
        ultimoPedidoDeTela = { kind: a?.kind ?? "screen", sourceId: a?.sourceId ?? null, audio: a?.audio === true };
        set({
          shares: [
            ...state.shares,
            {
              sessionId: "",
              presenterId: state.localId,
              channelId: state.channelId,
              viewerCount: 0,
              quality,
              phase: "starting",
              sourceLabel: "",
              comAudio: false,
              motivoDaFalha: null,
              saude: [],
              oculto: false,
            },
          ],
          expanded: true,
        });
        void portaDeTela
          ?.apresentar({
            communityId: state.communityId,
            channelId: state.channelId,
            localId: state.localId,
            quality,
            ...ultimoPedidoDeTela,
          })
          .then(({ sessionId, sourceLabel, comAudio }) => {
            if (tentativa !== tentativaDeTela) return;
            set((s) => {
              const minha = minhaTela(s.shares, s.localId);
              if (minha === undefined) return {};
              return {
                telaSeq: s.telaSeq + 1,
                shareSessionId: sessionId,
                shares: comTela(s.shares, minha.sessionId, (t) => ({ ...t, sessionId, phase: "live", sourceLabel, comAudio })),
                capturaDaTela: portaDeTela?.perfilDeCaptura() ?? CAPTURA_LIVRE,
                participants: s.participants.map((p) =>
                  p.identityId === s.localId ? { ...p, sharingScreen: true } : p,
                ),
              };
            });
          })
          .catch((e: unknown) => {
            if (tentativa !== tentativaDeTela) return;
            // Desistir na caixa do sistema não é falha, e só isso fica calado.
            const motivo = motivoDaFalhaDeCaptura(e);
            if (motivo !== null) {
              get().telaFalhou(motivo);
              return;
            }
            set((s) => ({
              shares: s.shares.filter((t) => minhaTela([t], s.localId) === undefined),
              shareSessionId: null,
            }));
          });
      },

      stopShare: () => {
        tentativaDeTela++;
        void portaDeTela?.parar().catch(() => undefined);
        set((state) => ({
          telaSeq: state.telaSeq + 1,
          shares: state.shares.filter((s) => minhaTela([s], state.localId) === undefined),
          shareSessionId: null,
          capturaDaTela: CAPTURA_LIVRE,
          participants: state.participants.map((p) =>
            p.identityId === state.localId ? { ...p, sharingScreen: false } : p,
          ),
        }));
      },

      /** O estado só muda quando valeu: anunciar "Baixa" e continuar mandando em alta seria mentira. */
      setQuality: (quality) => {
        const { shareSessionId, shares, localId } = get();
        if (shareSessionId === null || minhaTela(shares, localId) === undefined) return;
        void portaDeTela
          ?.definirQualidade(shareSessionId, quality)
          .then((valeu) => {
            if (valeu) set((s) => ({ shares: comTela(s.shares, shareSessionId, (t) => ({ ...t, quality })) }));
          })
          .catch(() => undefined);
      },

      /** O que volta para o estado é o que a trilha ficou entregando: a fonte pode aproximar ou ignorar o pedido. */
      definirCaptura: (patch) => {
        const { shares, localId, capturaDaTela } = get();
        if (minhaTela(shares, localId) === undefined) return;
        void portaDeTela
          ?.definirCaptura({ ...capturaDaTela, ...patch })
          .then((efetivo) => set({ capturaDaTela: efetivo }))
          .catch(() => undefined);
      },

      retryShare: (sessionId) => {
        const { shares, localId } = get();
        const minha = minhaTela(shares, localId);
        const alvo = sessionId === undefined ? minha : shares.find((s) => s.sessionId === sessionId);
        if (alvo === undefined) return;
        if (alvo !== minha) {
          pedirImagem(alvo.sessionId);
          return;
        }
        get().stopShare();
        get().startShare({ quality: alvo.quality, ...ultimoPedidoDeTela });
      },

      /* ── A tela dos outros (§17.5) ── */

      alternarVideoRecebido: (sessionId) => {
        const { shares, localId } = get();
        const alvo = shares.find((s) => s.sessionId === sessionId);
        // Quem apresenta não oculta a própria conferência.
        if (alvo === undefined || alvo === minhaTela(shares, localId)) return;
        if (alvo.oculto) {
          if (!get().expanded) set({ expanded: true });
          pedirImagem(sessionId);
          return;
        }
        cancelarTimeoutDeInicio(sessionId);
        set((s) => ({ shares: comTela(s.shares, sessionId, (t) => ({ ...t, oculto: true, recebendoViaPar: false, semBanda: false, espera: null })) }));
        void portaDeTela?.deixarDeAssistir(sessionId).catch(() => undefined);
      },

      telaComecou: ({ sessionId, presenterKey, channelId }) => {
        const state = get();
        if (state.channelId !== channelId) return;
        // A minha já está de pé, com o que só este computador sabe dela. Falta só a chave.
        const minha = minhaTela(state.shares, state.localId);
        if (presenterKey.toLowerCase() === state.localId?.toLowerCase()) {
          if (minha === undefined) return;
          set({
            telaSeq: state.telaSeq + 1,
            shareSessionId: sessionId,
            shares: comTela(state.shares, minha.sessionId, (s) => ({ ...s, sessionId })),
          });
          return;
        }
        if (state.shares.some((s) => s.sessionId === sessionId)) return;
        // Anúncio não é assinatura. O prazo e o tráfego só começam com o clique em Assistir.
        set({
          telaSeq: state.telaSeq + 1,
          shares: [
            ...state.shares,
            {
              sessionId,
              presenterId: presenterKey,
              channelId,
              viewerCount: 0,
              quality: "balanced",
              phase: "available",
              sourceLabel: "",
              comAudio: false,
              motivoDaFalha: null,
              saude: [],
              oculto: true,
            },
          ],
          participants: state.participants.map((p) =>
            p.identityId.toLowerCase() === presenterKey.toLowerCase() ? { ...p, sharingScreen: true } : p,
          ),
        });
      },

      /**
       * Abre a grade **na primeira vez**: a imagem se anuncia de novo depois de cada "Mostrar" e de cada
       * queda de rede, e reabrir a chamada de quem a recolheu seria tomar a tela dela.
       */
      telaChegou: (sessionId) => {
        cancelarTimeoutDeInicio(sessionId);
        set((state) => {
          const tela = state.shares.find((s) => s.sessionId === sessionId);
          if (tela === undefined || tela.oculto) return {};
          return {
            shares: comTela(state.shares, sessionId, (s) => ({ ...s, phase: "live", chegou: true, semBanda: false, espera: null })),
            expanded: state.expanded || tela.chegou !== true,
          };
        });
      },

      telaSemCaminho: (pares) =>
        set((state) => {
          const minha = minhaTela(state.shares, state.localId);
          if (minha === undefined) return {};
          return { shares: comTela(state.shares, minha.sessionId, (s) => ({ ...s, semCaminho: [...pares] })) };
        }),

      telaParou: (sessionId) => {
        cancelarTimeoutDeInicio(sessionId);
        const state = get();
        const encerrada = state.shares.find((s) => s.sessionId === sessionId);
        if (encerrada === undefined) return;
        const minha = encerrada === minhaTela(state.shares, state.localId);
        const semTela = (id: string): VoiceParticipant[] =>
          state.participants.map((p) =>
            p.identityId.toLowerCase() === id.toLowerCase() ? { ...p, sharingScreen: false } : p,
          );
        // Pode ter acabado sem eu pedir: tiraram a permissão, ou o canal acabou. Só tirar da tela
        // deixaria a captura viva, com o aviso do sistema aceso.
        if (minha) void portaDeTela?.parar().catch(() => undefined);
        // A que falhou deixa o cartão com o motivo, até a pessoa tentar de novo ou sair.
        if (minha && encerrada.phase === "failed") {
          set({ telaSeq: state.telaSeq + 1, shareSessionId: null, participants: semTela(encerrada.presenterId) });
          return;
        }
        const restantes = state.shares.filter((s) => s !== encerrada);
        const aindaMostra = restantes.some(
          (s) => s.presenterId.toLowerCase() === encerrada.presenterId.toLowerCase(),
        );
        set({
          telaSeq: state.telaSeq + 1,
          shares: restantes,
          ...(minha ? { shareSessionId: null, capturaDaTela: CAPTURA_LIVRE } : {}),
          ...(aindaMostra ? {} : { participants: semTela(encerrada.presenterId) }),
        });
      },

      telaMudouEspectadores: ({ sessionId, viewerCount }) =>
        set((state) => ({ shares: comTela(state.shares, sessionId, (s) => ({ ...s, viewerCount })) })),

      telaMediuSaude: (viewers) =>
        set((state) => {
          const minha = minhaTela(state.shares, state.localId);
          if (minha === undefined) return {};
          return { shares: comTela(state.shares, minha.sessionId, (s) => ({ ...s, saude: [...viewers] })) };
        }),

      telaFalhou: (motivo, sessionId) => {
        const { shares, localId } = get();
        const alvo = sessionId ?? minhaTela(shares, localId)?.sessionId;
        if (alvo === undefined) return;
        cancelarTimeoutDeInicio(alvo);
        set((s) => ({ shares: comTela(s.shares, alvo, (t) => ({ ...t, phase: "failed", motivoDaFalha: motivo })) }));
      },
    }),
    {
      name: "comunidade-p2p:voice",
      version: 1,
      partialize: (state) => {
        const { selfMuted, selfDeafened, mudoAntesDeEnsurdecer, musicaVolume, reverb } = state;
        return { selfMuted, selfDeafened, mudoAntesDeEnsurdecer, musicaVolume, reverb };
      },
      // O reverb é da conta. Os níveis e o estado dos dispositivos são deste computador.
      storage: armazenamentoPorConta({
        globais: ["selfMuted", "selfDeafened", "mudoAntesDeEnsurdecer", "musicaVolume"],
      }),
    },
  ),
);

/* ─── Seletores ──────────────────────────────────────────────────── */

/** Estado da identidade local dentro da chamada (mudo, câmera, …). */
export function useLocalParticipant(): VoiceParticipant | undefined {
  return useVoiceStore((state) => state.participants.find((p) => p.identityId === state.localId));
}

/** §8, 1.1 — o que os dois botões da barra de usuário mostram: a chamada, ou a preferência fora dela. */
export function useSelfAudio(): { muted: boolean; deafened: boolean } {
  return useVoiceStore(
    useShallow((state) => {
      const eu = state.participants.find((p) => p.identityId === state.localId);
      return { muted: eu?.muted ?? state.selfMuted, deafened: eu?.deafened ?? state.selfDeafened };
    }),
  );
}

/** Estou na sala deste canal. A tela aberta para dizer por que não entrei não conta (§11 B7). */
const estouNaSala = (state: VoiceState, channelId: string): boolean =>
  state.channelId === channelId && state.semChamada === null;

export function useIsInVoiceChannel(channelId: string): boolean {
  return useVoiceStore((state) => estouNaSala(state, channelId));
}

/** Quem está no canal de voz agora: a chamada em curso manda, e fora dela o que o núcleo anuncia. */
export function useVoiceChannelParticipantIds(channel: Channel): string[] {
  return useVoiceStore(
    useShallow((state) =>
      estouNaSala(state, channel.id)
        ? state.participants.map((p) => p.identityId)
        : (channel.voiceParticipantIds ?? []),
    ),
  );
}

/** Quantas pessoas estão no canal. De fora, é maior que a lista quando passa de cinco: só elas vêm com nome. */
export function useVoiceChannelCount(channel: Channel): number {
  return useVoiceStore((state) =>
    estouNaSala(state, channel.id)
      ? state.participants.length
      : (channel.voiceParticipantCount ?? channel.voiceParticipantIds?.length ?? 0),
  );
}

/** §17.5 — a rede de cada um que assiste à minha tela. */
export function useShareHealth(): ShareViewerHealthDto[] {
  return useVoiceStore(useShallow((state) => minhaTela(state.shares, state.localId)?.saude ?? SEM_SAUDE));
}

const SEM_SAUDE: ShareViewerHealthDto[] = [];
