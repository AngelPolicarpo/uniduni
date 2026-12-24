import { create } from "zustand";
import { persist } from "zustand/middleware";
import { armazenamentoPorConta } from "./persistenciaPorConta";
import { useSettingsStore } from "./settingsStore";
import { useToastStore } from "./toastStore";
import { codigoDoErro, IpcCommandError } from "../ipc/frames";
import { useShallow } from "zustand/react/shallow";
import type {
  Channel,
  MeshStatus,
  ScreenShareSession,
  VoiceParticipant,
} from "../domain/types";
import { type ShareViewerHealthDto } from "../ipc/api";
import { motivoDaFalhaDeCaptura } from "../live/recusaDeCaptura";
import { motivoDoErroDeMicrofone } from "../live/voz";
import { motivoDaRecusa } from "../live/recusas";

/**
 * Sessão de voz e compartilhamento de tela (§9, 2.3 / 2.3.1 / 2.4 · fluxos
 * B5, B6, B7 e C11).
 *
 * A chamada é **independente da navegação** (§4, C11): mora aqui e não na
 * comunidade/canal ativos, por isso sobrevive à troca de canal e até de
 * comunidade. Só existe uma sessão por vez — entrar em outro canal de voz
 * substitui a anterior, como no gênero.
 *
 * Nada disto é persistido, exceto a resposta ao consentimento de repasse
 * (§9, 2.4.1: "Lembrar minha escolha para esta comunidade"): estado de
 * conexão é sempre do agora.
 */


/* ─── Tipos ──────────────────────────────────────────────────────── */

/**
 * `reconnecting` — §17.4 (emenda de 2026-12-01, B48): o host perdeu a sessão desta chamada
 * (o canal com ele caiu, ou ele reiniciou) e a chamada espera para voltar sozinha. Não é
 * `failed`: nada falhou de quem está aqui, e a volta não pede clique. Não é `connecting`:
 * não há com quem conectar enquanto o host não volta.
 */
export type VoiceStage = "connecting" | "connected" | "failed" | "reconnecting";

/**
 * §11 B7 — por que não há chamada, com a tela dela ainda aberta para dizer: o host não deixou
 * entrar (`recusa`), o pedido não chegou a ele (`falha`), ou ele a encerrou (`encerramento`).
 *
 * Não é o `failed` da malha que não conectou com ninguém: ali a pessoa está na sala, de microfone
 * aberto, e os controles valem. Aqui não há o que controlar nem quem mostrar na sala.
 */
export interface SemChamada {
  por: "recusa" | "falha" | "encerramento";
  /** Um pedido novo pode ter outra resposta. */
  adiantaTentar: boolean;
}

/** O que o store precisa da malha — nada de WebRTC atravessa esta fronteira. */
export interface PortaDeMalha {
  entrar: (a: { communityId: string; channelId: string; localId: string }) => Promise<void>;
  sair: () => Promise<void>;
  /** §15.4 `voice.setSelf` — mudo/ensurdecido/câmera/fala vão ao host, que publica no roster. */
  mudarSelf: (patch: { muted?: boolean; deafened?: boolean; cameraOn?: boolean; speaking?: boolean }) => void;
  /**
   * §17.4 L-12 — o efeito REAL das três decisões locais de áudio. `mudarSelf` conta ao host
   * e acende o ícone dos outros; nada disso interrompe som. Quem interrompe é isto:
   * `definirMudo` desliga a trilha do microfone, `definirSurdo` e `definirVolume` mexem na
   * saída de cada par. Sem essa metade, mudo e ensurdecer eram decoração.
   */
  definirMudo: (mudo: boolean) => void;
  definirSurdo: (surdo: boolean) => void;
  definirVolume: (peerHex: string, volume: number) => void;
  /**
   * §17.4 (emenda de 2026-08-28) — o mute IMPOSTO pelo modo de fala/fila: corta a trilha
   * que sai (mic + música), e quem o desfaz é o roster. Opcional: ponte anterior não o
   * conhece, e aí o roster continua sendo a única fonte (comportamento de antes).
   */
  definirMudoImpositivo?: (imposto: boolean) => void;
  /**
   * §10, 3.1 (B47) — trocar de microfone DURANTE a chamada: re-captura e `replaceTrack` em
   * todos os pares, sem renegociação. Opcional pelas mesmas razões do imposto: ponte
   * anterior não o conhece, e aí a escolha nova vale na próxima chamada (comportamento antigo).
   */
  trocarMicrofone?: (deviceId: string) => Promise<void>;
  /** §10, 3.1 (B47) — o `inputVolume` ao vivo: o ganho do que ESTA máquina transmite. */
  definirVolumeEntrada?: (p: number) => void;
  /**
   * §17.5 (emenda de 2026-08-28) — o Modo Música inteiro: autorização local, captura de
   * sistema e mixagem na trilha de saída. O `MediaStream` NUNCA atravessa para o store —
   * o que volta é o desfecho nomeado.
   *
   * **Emenda de 2026-09-03 — um desfecho por causa.** Havia um `indisponivel` só, e ele
   * cobria quatro falhas diferentes numa frase que acusava a PLATAFORMA. Num Windows, que
   * é onde o Modo Música sempre funcionou, essa frase mandou a investigação para o lado
   * errado. Agora cada ramo tem nome:
   *
   * - `null` — ligou.
   * - `"negado"` — o núcleo recusou: falta `voice_share_screen` (§15.4 `music.start`).
   * - `"sem-chamada"` — o núcleo ainda não tem, ou já não tem, a chamada em que tocar.
   * - `"cancelada"` — a pessoa fechou a caixa do sistema. É desistência: não mostra erro.
   * - `"indisponivel"` — a plataforma não tem captura de áudio de sistema. Só isto pode
   *   dizer "nesta plataforma".
   * - `"recusada"` — a captura foi recusada no caminho (o main negou, o núcleo não
   *   respondeu, ou o Chromium falhou). É o desfecho cuja razão mora no log do main.
   * - `"sem-som"` — a captura subiu, mas sem trilha de áudio: há imagem e não há som.
   * - `"sem-mistura"` — o som chegou e o grafo de mixagem não montou (sem microfone na
   *   chamada, ou sem `AudioContext`).
   */
  definirMusica: (
    ligada: boolean,
  ) => Promise<{
    erro: "indisponivel" | "negado" | "sem-chamada" | "cancelada" | "recusada" | "sem-som" | "sem-mistura" | null;
  }>;
  /** Volume da música 0..100 (§17.5 — só a perna de sistema do grafo). */
  definirVolumeMusica: (volume: number) => void;
  /**
   * §15.4 `voice.muteParticipant` / §17.4 L-12 — silenciar OUTRO participante. É **conselho
   * ao cliente do alvo**, e o caminho do conselho é o host: ele marca `muted` no roster e
   * republica, e o cliente do alvo lê isso como imposição (`definirMudoImpositivo`) e corta
   * a trilha que sai. Sem esta linha o botão só pintava o ícone desta máquina, e o próximo
   * roster o desfazia — silenciar era decoração, exatamente o que L-12 manda a UI distinguir
   * de "removido da chamada".
   *
   * Opcional pelas mesmas razões das vizinhas: uma ponte anterior não a conhece.
   */
  mutarParticipante?: (identityKey: string, muted: boolean) => Promise<void>;
  /** §15.4 `relay.respondConsent` — envia a resposta de consentimento ao núcleo. */
  responderConsentimento?: (a: { communityId: string; accept: boolean; remember: boolean }) => Promise<void>;
  /** Épico 4 — os streams que a gravação local mistura (pares + mic). */
  fluxosParaGravacao: () => MediaStream[];
}

let portaDeMalha: PortaDeMalha | null = null;

/**
 * O que o store precisa da câmera — §17.2. Nada de `MediaStream` atravessa esta fronteira:
 * o pixel mora em `live/cameraStreams.ts`, como o da tela.
 *
 * `ligar` **não lança**: devolve o motivo já em português (§20.1). Uma câmera que não liga
 * é um desfecho previsto — o SO nega, o dispositivo sumiu, outro aplicativo o tomou —, e
 * cada um desses pede uma ação diferente de quem está do lado de cá.
 */
export interface PortaDeCamera {
  ligar: () => Promise<{ erro: string | null }>;
  desligar: () => Promise<void>;
}

let portaDeCamera: PortaDeCamera | null = null;

/**
 * O que o store precisa da fila de karaokê (§16.4) — a fronteira espelha a de voz: nada
 * de transporte atravessa, e as recusas chegam nomeadas (§20.1).
 */
export interface PortaDeFila {
  entrar: (a: { communityId: string; channelId: string }) => Promise<void>;
  sair: (a: { communityId: string; channelId: string }) => Promise<void>;
  moderar: (a: { communityId: string; channelId: string; action: "promote" | "skip" | "remove" | "addTime" | "open" | "close"; targetKey?: string; seconds?: number }) => Promise<void>;
}

let portaDeFila: PortaDeFila | null = null;

/**
 * A entrada em voo é invalidada por `geracaoDaEntrada` quando a chamada muda de dono: entrar em
 * outro canal, tentar de novo, sair, nova perda. A recusa de um canal chegava com a pessoa já em
 * outro, e aparecia nele.
 *
 * Da volta depois de o host perder a sessão (§17.4, emenda de 2026-12-01, B48), `voltaPedidaDeNovo`
 * guarda o "o host voltou" que chega enquanto uma tentativa ainda está a caminho, para que a falha
 * dela não deixe a chamada parada.
 */
let geracaoDaEntrada = 0;
let voltaEmCurso = false;
let voltaPedidaDeNovo = false;

/** O que estiver a caminho não é mais desta chamada. Devolve a geração de quem vem depois. */
function abandonarEntrada(): number {
  voltaEmCurso = false;
  voltaPedidaDeNovo = false;
  return ++geracaoDaEntrada;
}

/**
 * O último estado de conexão de cada par DESTA chamada, por chave em minúsculas. A conexão pode ser
 * aberta pela resposta de `voice.join` antes de o `voice.roster` pôr a pessoa na lista (§16.3 regra
 * 1: eventos não têm ordem garantida), e o estado que chegasse nesse intervalo se perdia. Não
 * atravessa chamadas: quem falhou na anterior começaria a seguinte em "Sem conexão com você".
 */
const estadoDosPares = new Map<string, MeshStatus>();

/** O host só pode ainda não ter voltado: a chamada continua esperando. */
function falhaPassageira(e: unknown): boolean {
  const codigo = codigoDoErro(e);
  return codigo === "E_HOST_UNAVAILABLE" || codigo === "E_TIMEOUT";
}

/** §16.4 — o que a fila diz a quem tinha lugar nela e o perdeu com a queda (B48). */
export const AVISO_DE_LUGAR_PERDIDO =
  "Você perdeu o seu lugar na fila quando a chamada caiu. Entre de novo para pedir a vez.";

/** Esta instalação estava na fila — com a vez ou esperando. */
function estouNaFila(
  fila: { items: ReadonlyArray<{ keyHex: string }>; turn: { keyHex: string } | null } | null,
  localId: string | null,
): boolean {
  if (fila === null || localId === null) return false;
  const eu = localId.toLowerCase();
  return fila.turn?.keyHex.toLowerCase() === eu || fila.items.some((i) => i.keyHex.toLowerCase() === eu);
}

/**
 * Toda entrada passa por aqui (§8, 1.1): a malha fica sabendo do mudo ANTES de capturar, e a
 * trilha do microfone nasce cortada. Dito depois de `entrar`, cabia entre os dois a espera pelo
 * host, e quem tinha entrado mudo era ouvido até ele responder.
 *
 * Com "Apertar para falar", entra-se sempre calado. A preferência guardada não basta: ela fica
 * aberta se o aplicativo fechou com a tecla apertada, ou se o microfone foi aberto pelo botão.
 *
 * `inicio` é o estado da chamada que começa, e vai num `set` só com quem entra: `live/sons.ts`
 * toma o `participants` seguinte pela lista do host, e um segundo `set` daqui passava por ela.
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
  // Fechar vale já. Abrir espera a malha largar a chamada anterior (`join`, em `sincronizacao.ts`):
  // daqui, o microfone que a música segurava ainda saía por ela.
  if (mudo) portaDeMalha?.definirMudo(true);
  return portaDeMalha?.entrar(a);
}

/**
 * O que o host fica sabendo do mudo próprio. Com música, nada: ele é só da captura (§17.5 item 5), a
 * música segue saindo, e o `muted` do roster continua dizendo apenas o que o host impôs.
 */
function mudoParaOHost(mudo: boolean): { muted?: boolean } {
  return mudo && useVoiceStore.getState().musicaAtiva ? {} : { muted: mudo };
}

/**
 * O mudo do PRÓPRIO microfone. São três coisas: refletir no estado local, contar ao host (que
 * acende o ícone dos outros) e desligar a trilha, sem a qual ela continuaria transmitindo.
 *
 * O estado muda ANTES dos efeitos: quem aplica a saída de áudio lê o store, e lê-lo antes do
 * `setState` devolveria o valor velho.
 */
function definirMudoProprio(mudo: boolean): void {
  const s = useVoiceStore.getState();
  // Desmutar com o áudio ensurdecido não faz sentido: sair do mudo também tira do ensurdecido
  // (convenção do gênero).
  const saiDoSurdo = !mudo && s.selfDeafened;
  useVoiceStore.setState({
    selfMuted: mudo,
    selfDeafened: mudo ? s.selfDeafened : false,
    mudoPelaMusica: false,
    participants: s.participants.map((p) =>
      p.identityId === s.localId
        ? { ...p, muted: mudo || s.mudoImposto, deafened: mudo ? p.deafened : false, speaking: false }
        : p,
    ),
  });
  portaDeMalha?.mudarSelf({
    ...mudoParaOHost(mudo),
    ...(mudo ? { speaking: false } : {}),
    ...(saiDoSurdo ? { deafened: false } : {}),
  });
  portaDeMalha?.definirMudo(mudo);
  if (saiDoSurdo) portaDeMalha?.definirSurdo(false);
}

/** §17.5 (US-02) — "Microfone mudo enquanto toca". */
function fecharPelaMusica(): void {
  const { selfMuted, selfDeafened, mudoAntesDeEnsurdecer } = useVoiceStore.getState();
  if (!selfMuted) definirMudoProprio(true);
  // Ensurdecido, o microfone já está fechado, e o que a música segura é a volta dele.
  else if (selfDeafened && !mudoAntesDeEnsurdecer) useVoiceStore.setState({ mudoAntesDeEnsurdecer: true });
  else return;
  useVoiceStore.setState({ mudoPelaMusica: true });
}

/**
 * O microfone como estava antes da música, que acabou. Só volta o que ela fechou: com "Apertar para
 * falar" quem abre é a tecla, e ensurdecido ele volta junto com o som.
 */
function semOMudoDaMusica(
  s: VoiceState,
): Pick<VoiceState, "mudoPelaMusica" | "selfMuted" | "mudoAntesDeEnsurdecer"> {
  const volta = s.mudoPelaMusica && !useSettingsStore.getState().pttAtivo;
  return {
    mudoPelaMusica: false,
    selfMuted: s.selfMuted && (s.selfDeafened || !volta),
    mudoAntesDeEnsurdecer: s.mudoAntesDeEnsurdecer && !volta,
  };
}

/** Com a chamada de pé, devolver o microfone é também abrir a trilha. Diz se ele abriu. */
function devolverMicrofone(): boolean {
  const estavaMudo = useVoiceStore.getState().selfMuted;
  useVoiceStore.setState(semOMudoDaMusica);
  const s = useVoiceStore.getState();
  if (s.selfMuted === estavaMudo) return false;
  // Sem contar ao host: com música ele não soube deste mudo, e um `muted: false` daqui desfaria o
  // silêncio que alguém tivesse posto.
  useVoiceStore.setState({
    participants: s.participants.map((p) => (p.identityId === s.localId ? { ...p, muted: s.mudoImposto } : p)),
  });
  portaDeMalha?.definirMudo(false);
  return true;
}

/** A música parou com a chamada de pé. Sem ela, o mudo próprio cala tudo, e o host volta a saber dele. */
function musicaParou(): boolean {
  useVoiceStore.setState({ musicaAtiva: false, musicaPendente: false, musicaErro: null });
  const abriu = devolverMicrofone();
  if (useVoiceStore.getState().selfMuted) portaDeMalha?.mudarSelf({ muted: true });
  return abriu;
}

/**
 * §17.5 — iniciando · ativo · falha. `optimizing` era a transição estrela→árvore que A20
 * revogou (B26): sem árvore, não há distribuição a otimizar e o banner mentiria.
 */
export type SharePhase = "starting" | "live" | "failed";

export type ShareQuality = ScreenShareSession["quality"];

export interface ActiveShare extends ScreenShareSession {
  /**
   * §17.5 — a chave da sessão. Passou a ser obrigatória quando o canal deixou de ter no
   * máximo uma transmissão (2026-08-26): com várias vivas ao mesmo tempo, "a sessão" não
   * identifica mais nada. Vazio enquanto a MINHA está em `starting` — o host ainda não
   * respondeu com o id, e quem a identifica nesse intervalo é `presenterId`.
   */
  sessionId: string;
  phase: SharePhase;
  /**
   * A imagem já chegou aqui alguma vez. Ausente = ainda não, e aí não se sabe se quem
   * compartilha terminou de escolher a fonte: `share.started` sai antes da captura. É o que
   * separa "esperando" de "a imagem se perdeu" quando o prazo estoura (emenda de 2026-12-22).
   */
  chegou?: boolean;
  /** Só em `starting`, passado o prazo: por que ainda não há imagem. Ausente = "Preparando…". */
  espera?: string | null;
  /**
   * Só na MINHA transmissão: quem está na audiência e não a recebe, porque o caminho até a
   * pessoa é relayado e a tela não vai por ele (§17.3).
   */
  semCaminho?: readonly string[];
  /**
   * §17.5 — quem assiste ocultou **esta** transmissão. É por sessão porque a decisão é por
   * sessão: com duas telas no canal, esconder uma não diz nada sobre a outra.
   *
   * **Ocultar é deixar de receber** (emenda de 2026-12-07, B37): `share.leave` tira esta
   * máquina da audiência, e quem apresenta para de enviar a ela. Era só exibição local, e
   * a trilha continuava chegando — com várias telas no canal, o download e a decodificação
   * de todas eram pagos por quem não tinha como recusar nenhuma. A conexão de voz continua
   * de pé; os outros espectadores não são afetados; quem apresenta deixa de contar esta
   * máquina.
   */
  oculto: boolean;
  /** O que está sendo transmitido, como a fonte real se chama (`track.label`). */
  sourceLabel: string;
  /**
   * §17.5 — a transmissão leva som. **Medido na trilha capturada**, não pedido: a fonte
   * pode não separar o áudio dela, e um selo "com áudio" sobre uma transmissão muda é a
   * mesma categoria de mentira que §90 tirou do contador de espectadores.
   *
   * Só o apresentador o conhece — quem assiste ouve (ou não) e não precisa de selo.
   */
  comAudio: boolean;
  /** `share.failed` (§15.5) — por que a transmissão não subiu. */
  motivoDaFalha: string | null;
  /**
   * §17.5 — saúde por espectador, **só no apresentador**. Vem de `share.health`, que o
   * núcleo consolida a partir do que este renderer mediu (`share.report`).
   */
  saude: ShareViewerHealthDto[];
}

/**
 * §17.7 — o pedido de consentimento de **relay voluntário**. Diferente da árvore, isto NÃO
 * foi revogado: é v2, e §15.5 declara `relay.consentRequested{communityId, reason}`. Fica
 * dormente até o relay existir (B27/B30) — o que mudou nesta fatia é o gatilho, que era a
 * transição estrela→árvore e não existe mais.
 */
export interface ConsentRequest {
  communityId: string;
  reason: string;
}

/** O que o store precisa da estrela de tela — nada de WebRTC atravessa esta fronteira. */
export interface PortaDeTelaStore {
  apresentar: (a: {
    communityId: string;
    channelId: string;
    localId: string;
    quality: ShareQuality;
    kind: "screen" | "window";
    /** A fonte escolhida no seletor; `null` é "a primeira do tipo". */
    sourceId: string | null;
    /** Pedir o som da fonte junto — opt-in. */
    audio: boolean;
  }) => Promise<{ sessionId: string; sourceLabel: string; comAudio: boolean }>;
  parar: () => Promise<void>;
  /**
   * §15.4 `share.join` — entrar como espectador. Existe aqui, e não só em
   * `live/sincronizacao.ts`, porque **falhar ao entrar é reversível**: "Tentar novamente"
   * na tela de quem assiste tem de repetir o `share.join`, não a captura de quem apresenta.
   *
   * Devolve o motivo em português em vez de lançar, como a porta da câmera: uma recusa do
   * host é desfecho previsto, não exceção.
   */
  assistir: (sessionId: string) => Promise<{ erro: string | null }>;
  /**
   * §15.4 `share.leave` (emenda de 2026-12-07, B37) — sair da audiência, que é o "Ocultar"
   * de quem assiste. Não devolve erro: a única recusa possível é a sessão já ter acabado, e
   * aí o `share.stopped` do host tira a transmissão da tela de qualquer jeito.
   */
  deixarDeAssistir: (sessionId: string) => Promise<void>;
  /** Papel **apresentador** (§15.4, emenda de 2026-08-26): o teto de banda da transmissão. */
  definirQualidade: (sessionId: string, quality: ShareQuality) => Promise<boolean>;
  /** §17.5 emendado — resolução e taxa de quadros da captura; local, sem host. */
  definirCaptura: (a: PerfilDeCaptura) => Promise<PerfilDeCaptura>;
  perfilDeCaptura: () => PerfilDeCaptura;
  /** O caminho com esta pessoa é relayado? Então a tela dela não vem até aqui (§17.3). */
  viaRelay?: (parHex: string) => Promise<boolean>;
}

/**
 * §17.5 — o que a captura do apresentador está entregando. `null` é "como a fonte
 * entregar": ausência de restrição, que é o padrão e não um valor.
 */
export interface PerfilDeCaptura {
  height: number | null;
  frameRate: number | null;
}

interface VoiceState {
  channelId: string | null;
  communityId: string | null;
  /** Quem a identidade local é dentro desta comunidade (§8, 1.3). */
  localId: string | null;
  stage: VoiceStage;
  /** §17.3/§9 (2.3) — por que a chamada não fechou. `conn-failed` é estado desenhado. */
  motivoDaFalha: string | null;
  /** Inclui a identidade local — §18: sozinha, a grade mostra o tile dela. */
  participants: VoiceParticipant[];
  /** Grade expandida (2.3) vs. só a barra persistente (2.3.1). */
  expanded: boolean;
  /**
   * §9, 2.3.2 — "fixar um tile como principal (clique duplo — desfaz com outro
   * clique duplo)". Quem está fixado sai da grade e ocupa a área grande, junto das
   * transmissões de §17.5 se houver alguma; o resto vira a tira de miniaturas que
   * §9 2.4 já descreve. `null` é a grade normal.
   *
   * É estado da chamada, não preferência: morre com ela, como a música e a fila.
   */
  fixadoId: string | null;
  /** Fixa, ou desfixa se já for o fixado (§9, 2.3.2). */
  alternarFixado: (identityId: string) => void;
  /**
   * §17.5 — as transmissões vivas do canal, na ordem em que começaram. **Lista desde
   * 2026-08-26**: `E_ALREADY_SHARING` por canal era `RT-06`, uma contradição entre
   * documentos resolvida a favor do que já estava escrito, e não uma restrição de
   * arquitetura — a trilha de tela pega carona na conexão de voz que já existe entre cada
   * par, então um segundo apresentador não abre malha nova.
   */
  shares: ActiveShare[];
  /** `sessionId` da sessão de tela viva — a chave de todo comando de §15.4. */
  shareSessionId: string | null;
  /**
   * §17.5 — o perfil de captura do APRESENTADOR, como a fonte o está entregando. Espelho de
   * `getSettings()` da trilha, nunca do que foi pedido: entre pedir e conseguir há a fonte.
   * Um por instalação, porque a captura de tela de uma instalação é uma só.
   */
  capturaDaTela: PerfilDeCaptura;
  /** §17.7 — dormente até o relay voluntário existir; a decisão persistida já vale. */
  consentRequest: ConsentRequest | null;
  relayDecisionByCommunity: Record<string, boolean>;
  /** Volume individual por participante, 0-100 (§9, 2.3 · §8, 1.4). */
  volumeById: Record<string, number>;
  /**
   * §8, 1.1 — mudo e ensurdecer da barra de usuário: **preferência da instalação**, não
   * estado da chamada. Persistidos e válidos fora dela, para que entrar num canal já
   * mudo seja possível — que é a razão de o controle existir no rodapé e não só dentro
   * da sessão. Dentro da chamada quem manda continua sendo o roster: estes dois são o
   * que a máquina pede, o participante local é o que o host publicou.
   */
  selfMuted: boolean;
  selfDeafened: boolean;
  /** Já estava mudo ao ensurdecer: voltar a ouvir não abre o microfone dele. */
  mudoAntesDeEnsurdecer: boolean;
  /**
   * §17.4 — quem me cala é o host: fora da vez no karaokê, canal em que só fala quem administra, ou
   * alguém que me silenciou. Corta tudo o que sai, música incluída, e só o roster desfaz.
   */
  mudoImposto: boolean;
  /**
   * §17.5 (emenda de 2026-08-28) — Modo Música. `ativa` é estado da CHAMADA (morre com
   * ela — a captura é da sessão); `volume` e `mutarMicJunto` são preferência da
   * instalação, persistidos como os vizinhos. `mutarMicJunto` é o US-02: quem toca música
   * não quer o microfone do ambiente junto — ligá-la muta o microfone de uma vez.
   */
  musicaAtiva: boolean;
  /** Entre o clique e o desfecho da captura do Modo Música, que pode esperar a caixa do sistema. */
  musicaPendente: boolean;
  musicaErro: string | null;
  musicaVolume: number;
  musicaMutarMic: boolean;
  /** Quem fechou o microfone foi a música (US-02), e não a pessoa: quando ela acaba, ele volta. */
  mudoPelaMusica: boolean;
  /**
   * §16.4 (emenda de 2026-08-28) — a fila de karaokê do canal em chamada, como o último
   * `voice.queueChanged` a entregou. Estado efêmero: morre com a chamada e é reconstruído
   * por `query.voiceQueue` quando o evento se perde (§15.1 regra 5). `null` = sem fila
   * conhecida (canal fora do modo fila, ou nada chegou ainda).
   */
  fila: {
    channelId: string;
    open: boolean;
    items: Array<{ keyHex: string; queuedAt: number }>;
    turn: { keyHex: string; endsAt: number } | null;
  } | null;
  /** §16.4 — por que a entrada na fila foi recusada, em português (§20.1). */
  motivoDaFila: string | null;
  /**
   * §16.4 (emenda de 2026-12-01, B48) — esta instalação tinha lugar na fila e o perdeu quando a
   * chamada caiu. A fila é efêmera: morre com o host, e quem cai da chamada sai dela. Sem esta
   * frase, quem estava com a vez voltava mudo, sem vez e sem saber por quê — o "todos mudos
   * sem evento nomeado" de B48. Sai quando a pessoa volta para a fila ou deixa a chamada.
   */
  avisoDaFila: string | null;
  /**
   * Havia lugar na fila quando a chamada caiu ou foi refeita, e a fila de depois ainda não
   * chegou. É a fila REAL que decide o aviso: refazer a chamada contra um host que manteve a
   * sessão devolve o lugar, e aí não houve perda nenhuma a anunciar.
   */
  lugarNaFilaAntes: boolean;
  /**
   * §11 B7 — `null` enquanto há chamada. Recusada ou encerrada pelo host, ela não volta sozinha
   * num resync de epoch (B43); a que nem chegou a ele, sim.
   */
  semChamada: SemChamada | null;
  /**
   * §17.2 — a captura da câmera está em curso. Entre o gesto e a imagem há o diálogo de
   * permissão do sistema, que pode demorar o tempo que a pessoa levar para responder.
   *
   * É estado próprio, e não um `cameraOn` otimista, pela razão de A25: ligar pode ser
   * NEGADO, e o botão que já se acendeu teria de apagar sozinho. O ícone da câmera é o que
   * o outro lado vê no roster — acendê-lo antes de haver imagem é a decoração que §85.2
   * tirou do mudo.
   */
  cameraPendente: boolean;
  /** §17.2 / `RT-10` — por que a câmera não ligou, em português, nomeado pela captura local. */
  erroDeCamera: string | null;
  /**
   * Quantas vezes o conjunto de câmeras vivas mudou. Não é contador de nada que a UI mostre:
   * é o que diz ao tile "há um `MediaStream` novo em `live/cameraStreams`, vá buscar".
   *
   * Existe porque o pixel mora fora do React de propósito (ele não serializa e não sobrevive
   * a ser recriado), e um par cuja câmera o roster já anunciou **antes** da trilha chegar não
   * teria nada mudando na própria linha para reexecutar o efeito. Sem isto, quem visse
   * `cameraOn: true` primeiro e a imagem depois ficaria com o tile preto até um render por
   * outro motivo.
   */
  cameraSeq: number;
  /**
   * O aviso de que há `MediaStream` de tela novo ou atualizado fora do React.
   * Mesma função do `cameraSeq`: o componente de tela observa este contador para
   * ligar o `<video>` sem depender de mudanças em `shares.phase`.
   */
  telaSeq: number;

  /**
   * §17.2 — a malha real, injetada por `live/sincronizacao.ts`. O store continua dono do
   * ESTADO que a tela lê; quem fala WebRTC é `live/voz.ts`. Sem porta (teste de componente,
   * Storybook), `join` só desenha o estado — não é simulação, é ausência declarada.
   */
  configurarVoz: (porta: PortaDeMalha | null) => void;
  /** `voice.roster` — o host publicou a lista. É ela que manda, não o palpite local. */
  aplicarRoster: (participantes: ReadonlyArray<{ keyHex: string; muted?: boolean; deafened?: boolean; speaking?: boolean; cameraOn?: boolean; sharing?: boolean }>) => void;
  /** Estado da conexão com UM par (§9, 2.3 — a falha é assimétrica e nomeada). */
  /** `null`: a conexão com esta pessoa foi fechada por este lado, e não há estado a guardar. */
  aplicarEstadoDoPar: (peerHex: string, estado: MeshStatus | null) => void;
  /**
   * `voice.revoked` para mim ou `voice.failed`: a chamada acabou por decisão do host
   * (§17.4). O motivo é **opcional** porque os dois eventos do MESMO encerramento chegam
   * separados e sem ordem garantida (§16.3 regra 1) — quem tem o motivo o entrega, quem
   * não tem preserva o que já foi entregue. `adiantaTentar` é `false` quando não há mais para
   * onde voltar: canal ou comunidade que acabaram.
   */
  encerradaPeloHost: (motivo?: string, adiantaTentar?: boolean) => void;
  /** A malha desistiu: prazo vencido sem par conectado, com o motivo já traduzido. */
  falhouAoConectar: (motivo: string) => void;
  join: (channel: Channel, localId: string) => void;
  retryJoin: () => void;
  /**
   * §17.4 (emenda de 2026-12-01, B48) — `voice.failed{host-unavailable}`: o host perdeu a
   * sessão desta chamada. Em vez de encerrá-la, a chamada passa a `reconnecting` e tenta
   * voltar na hora. Devolve `false` quando não há chamada a reconectar — fora de chamada, ou
   * já encerrada pelo host com motivo —, e aí quem chamou segue o encerramento de sempre.
   */
  perdeuOHost: () => boolean;
  /**
   * Uma tentativa de volta, se a chamada está em `reconnecting`. Falha passageira (o host
   * ainda não voltou) mantém a espera; recusa nomeada (canal apagado, sem permissão) vira
   * `failed` com o motivo. Quem chama de novo é o `host.statusChanged` de "online".
   */
  voltarAChamada: () => void;
  leave: () => void;
  /** O host respondeu que não falo agora: na entrada, ou recusando que eu abra o microfone. */
  caladoPeloHost: () => void;
  toggleMute: () => void;
  toggleDeafen: () => void;
  /** §17.5 (emenda de 2026-08-28) — ligar/desligar o Modo Música. */
  toggleMusica: () => Promise<void>;
  /** Volume da música 0–100 (§17.5). */
  definirMusicaVolume: (volume: number) => void;
  /** Preferência US-02: mutar o mic enquanto a música toca. */
  definirMusicaMutarMic: (quer: boolean) => void;
  /** A captura do som acabou por fora: o sistema a encerrou, ou o dispositivo sumiu. */
  musicaCaiu: () => void;
  /** §16.4 — aplica o instantâneo da fila vindo do evento (ou da consulta). */
  aplicarFila: (fila: { channelId: string; open: boolean; items: Array<{ keyHex: string; queuedAt: number }>; turn: { keyHex: string; endsAt: number } | null }) => void;
  /** §16.4 — entrar/sair da fila; recusas viram motivo nomeado. */
  entrarNaFila: () => Promise<void>;
  sairDaFila: () => Promise<void>;
  /** Ação de moderação da fila (§16.4), gated na UI por voice_mute_others. */
  moderarFila: (a: { action: "promote" | "skip" | "remove" | "addTime" | "open" | "close"; targetKey?: string; seconds?: number }) => Promise<void>;
  /**
   * Épico 4 — push-to-talk: pressionado abre o microfone, solto fecha. Reusa o caminho
   * completo do mute (estado + host + trilha); quem decide SE vale é o ouvinte de tecla,
   * que checa a preferência e o alvo do evento.
   */
  aplicarPTT: (pressionado: boolean) => void;
  /** Épico 4 — insumo da gravação local, via porta (nada de MediaStream no estado). */
  consultarFluxos: () => MediaStream[] | null;
  /** Injeção da porta (mesmo padrão de configurarVoz). */
  configurarFila: (porta: PortaDeFila) => void;
  /**
   * §17.2 — a câmera real: captura o dispositivo, põe a trilha na malha e conta ao host.
   * Devolve na hora; o que acontece depois é a captura, que pode ser negada (§93.3).
   */
  toggleCamera: () => void;
  /** §17.2 — a câmera real, injetada por `live/sincronizacao.ts`. */
  configurarCamera: (porta: PortaDeCamera | null) => void;
  /**
   * A câmera parou **fora do produto**: cabo puxado, dispositivo tomado por outro
   * aplicativo, permissão revogada com a chamada em curso. Quem avisa o host nesse caminho é
   * `live/sincronizacao.ts`, que é quem tem o evento — aqui só desce o estado.
   */
  cameraCaiu: (motivo: string | null) => void;
  /**
   * O microfone LOCAL sumiu com a chamada em curso (ou já entrou ausente): cabo
   * puxado, dispositivo tomado, permissão revogada. A chamada SEGUE em
   * somente-escuta — este campo é só o aviso não intrusivo que pede a troca de
   * dispositivo. `null` limpa (troca bem-sucedida, chamada nova). Espelho de
   * `cameraCaiu`, sem tocar no roster: o `muted` de §17.4 é do host, e marcá-lo
   * aqui imporia mudo (que corta a música junto) por um motivo local.
   */
  erroDeMicrofone: string | null;
  microfoneCaiu: (motivo: string | null) => void;
  /**
   * A câmera de um par **chegou**: a trilha é a prova, e ela pode chegar antes do roster
   * que a anuncia. O host continua mandando — o próximo `voice.roster` sobrepõe —, mas até
   * lá o tile mostra o que está de fato entrando em vez de esperar o eco.
   */
  cameraDoParChegou: (peerHex: string) => void;
  /**
   * A tela de um par chegou ou foi atualizada fora do React.
   */
  telaDoParChegou: (peerHex: string) => void;
  setExpanded: (expanded: boolean) => void;
  setVolume: (identityId: string, volume: number) => void;
  /** Silenciar outro participante — exige `voice_mute_others` (§10, 3.2). */
  setParticipantMuted: (identityId: string, muted: boolean) => void;

  /** §17.2/§17.5 — a estrela real, injetada por `live/sincronizacao.ts`. */
  configurarTela: (porta: PortaDeTelaStore | null) => void;
  startShare: (a?: {
    quality?: ShareQuality;
    kind?: "screen" | "window";
    sourceId?: string | null;
    audio?: boolean;
  }) => void;
  stopShare: () => void;
  /** §15.4 papel apresentador — o teto de banda com que a MINHA tela sai (§17.5). */
  setQuality: (quality: ShareQuality) => void;
  /** §17.5 — resolução e taxa de quadros da captura. Só quem apresenta, e sem host. */
  definirCaptura: (a: Partial<PerfilDeCaptura>) => void;
  /** §17.5 — quem assiste liga e desliga a EXIBIÇÃO local de UMA tela, nunca a transmissão. */
  alternarVideoRecebido: (sessionId: string) => void;
  /**
   * "Tentar novamente" — e o que se tenta depende de **quem eu sou nesta transmissão**.
   * Apresentador repete a captura inteira, com a mesma fonte; espectador repete o
   * `share.join`, que é a única coisa que falhou do lado dele. Sem essa distinção, o botão
   * que aparecia para quem assiste procurava a transmissão *dele* e não fazia nada.
   */
  retryShare: (sessionId?: string) => void;

  /** `share.started` (§15.5) — alguém começou a apresentar neste canal. */
  telaComecou: (a: { sessionId: string; presenterKey: string; channelId: string }) => void;
  /** A imagem da tela de outra pessoa começou a chegar. */
  telaChegou: (sessionId: string) => void;
  /** §17.3 — quem está na audiência da MINHA tela e não tem caminho direto para recebê-la. */
  telaSemCaminho: (pares: readonly string[]) => void;
  /** `share.stopped` (§15.5) — a sessão acabou, por quem apresenta ou por moderação. */
  telaParou: (sessionId: string) => void;
  /** `share.viewersChanged` (§15.5) — a audiência mudou de tamanho. */
  telaMudouEspectadores: (a: { sessionId: string; viewerCount: number }) => void;
  /** `share.health` (§15.5) — só ao apresentador. */
  telaMediuSaude: (viewers: readonly ShareViewerHealthDto[]) => void;
  /**
   * `share.failed` (§15.5) — uma transmissão não subiu, ou parou de valer para mim.
   *
   * `sessionId` não é opcional por preguiça: quem falha pode ser **a minha** transmissão
   * (que ainda não tem id, porque o host não respondeu) ou **a de outra pessoa que eu
   * estava assistindo** — o caso do espectador revogado de §17.5, que é justamente o que a
   * emenda de 2026-08-26 criou o evento para dizer. Sem o id, este caminho procurava sempre
   * a minha e o espectador ficava em "Preparando compartilhamento…" para sempre, com o
   * motivo descartado em silêncio (§94.3).
   */
  telaFalhou: (motivo: string, sessionId?: string) => void;

  /** §15.5 `relay.consentRequested` — requisição de consentimento voluntário recebida do núcleo. */
  pedirConsentimento: (request: ConsentRequest) => void;
  /** §15.4 `relay.respondConsent` — a decisão de §17.7, com "lembrar nesta comunidade". */
  respondConsent: (accept: boolean, remember: boolean) => void;

  /* Afinadores de §19.1 — sem rede real, nada disto acontece sozinho. */
  devSetPeerMesh: (identityId: string, status: MeshStatus) => void;
  devFailJoin: () => void;
}

/* ─── Porta da tela ──────────────────────────────────────────────── */

/**
 * A árvore de distribuição que morava aqui (`buildRelays`, `relayCandidates`,
 * `retopologize`, `EXTRA_VIEWER_IDS`) saiu inteira: A20 adiou o multicast em árvore para
 * fora do v1 e §17.5 fixou a estrela. Junto saíram os temporizadores que simulavam preparo,
 * otimização e reparo — não há o que simular quando existe rede de verdade (B26).
 */
let portaDeTela: PortaDeTelaStore | null = null;

const timeoutsDeInicioDeTela = new Map<string, ReturnType<typeof setTimeout>>();

/** §17.3 — o que se diz a quem assiste quando a tela não tem como chegar até aqui. */
const TELA_NAO_VEM_POR_RELAY =
  "Esta tela não chega até você: a conexão com quem compartilha não é direta, e a tela só vai por conexão direta. A voz e a câmera continuam.";

/**
 * §17.5 / Lacuna 1 — o prazo da imagem (10 s) de quem assiste. Impede que "Preparando
 * compartilhamento…" fique na tela indefinidamente sem dizer nada.
 *
 * **Estourar não é falha na primeira vez** (emenda de 2026-12-22). `share.started` sai quando o
 * host autoriza, antes de a pessoa escolher a fonte, e ela leva o tempo que quiser: dizer
 * "demorou muito para responder" era acusar um defeito que não havia, e que sumia sozinho
 * quando a imagem chegava. Quem já viu esta imagem e a pediu de volta sabe que ela existe, e aí
 * o silêncio é falha.
 */
export function agendarTimeoutDeInicio(sessionId: string): void {
  cancelarTimeoutDeInicio(sessionId);
  const timer = setTimeout(() => {
    timeoutsDeInicioDeTela.delete(sessionId);
    void prazoDaImagemEstourou(sessionId);
  }, 10_000);
  timeoutsDeInicioDeTela.set(sessionId, timer);
}

async function prazoDaImagemEstourou(sessionId: string): Promise<void> {
  const esperando = () =>
    useVoiceStore.getState().shares.find((s) => s.sessionId === sessionId && s.phase === "starting");
  const tela = esperando();
  if (tela === undefined) return;
  const relay = (await portaDeTela?.viaRelay?.(tela.presenterId).catch(() => false)) ?? false;
  // A imagem pode ter chegado, ou a pessoa ter tentado de novo, durante a pergunta.
  if (esperando() === undefined || timeoutsDeInicioDeTela.has(sessionId)) return;
  if (tela.chegou === true) {
    useVoiceStore
      .getState()
      .telaFalhou(relay ? TELA_NAO_VEM_POR_RELAY : "A transmissão demorou muito para responder.", sessionId);
    return;
  }
  const espera = relay
    ? TELA_NAO_VEM_POR_RELAY
    : "A imagem ainda não chegou. Quem compartilha pode estar escolhendo o que mostrar.";
  useVoiceStore.setState((s) => ({
    shares: comTela(s.shares, sessionId, (t) => ({ ...t, espera })),
    // Pelo relay a imagem não vem nunca, e é ela que abriria a grade: sem isto a pessoa não
    // saberia que há uma tela no ar que ela não vê.
    expanded: s.expanded || relay,
  }));
}

export function cancelarTimeoutDeInicio(sessionId: string): void {
  const timer = timeoutsDeInicioDeTela.get(sessionId);
  if (timer !== undefined) {
    clearTimeout(timer);
    timeoutsDeInicioDeTela.delete(sessionId);
  }
}

export function limparTodosTimeoutsDeTela(): void {
  for (const timer of timeoutsDeInicioDeTela.values()) {
    clearTimeout(timer);
  }
  timeoutsDeInicioDeTela.clear();
}

/**
 * O último pedido de transmissão desta máquina — o que "Tentar novamente" repete.
 *
 * Sem isto, `retryShare` reenviava só o perfil de qualidade: a fonte escolhida sumia e a
 * retentativa caía na primeira fonte do tipo, que é exatamente o defeito que o seletor de
 * §17.5 existe para corrigir. Quem tentou de novo transmitir a janela do editor recebia
 * outra janela qualquer, sem ter mudado nada.
 *
 * Não é estado de UI: nada renderiza a partir daqui, e o `ActiveShare` fala do que ESTÁ
 * acontecendo, não do que foi pedido.
 */
let ultimoPedidoDeTela: {
  kind: "screen" | "window";
  sourceId: string | null;
  audio: boolean;
} = { kind: "screen", sourceId: null, audio: false };

/**
 * Qual das minhas tentativas de transmitir é a corrente. Começar e parar a avançam; o desfecho
 * de uma anterior chega quando a caixa do sistema dela fecha, e não vale nada (emenda de
 * 2026-12-22). Valendo, desistir na caixa velha tirava da tela a transmissão nova, e a
 * captura dela seguia sem palco nem botão de parar.
 */
let tentativaDeTela = 0;

/* ─── Store ──────────────────────────────────────────────────────── */

const CAPTURA_LIVRE: PerfilDeCaptura = { height: null, frameRate: null };

/**
 * A transmissão que ESTA instalação apresenta, se houver. Com várias vivas no canal
 * (§17.5, 2026-08-26), "a minha" é a que tem a minha chave — não a única que existe.
 */
function minhaTela(shares: readonly ActiveShare[], localId: string | null): ActiveShare | undefined {
  if (localId === null) return undefined;
  const eu = localId.toLowerCase();
  return shares.find((s) => s.presenterId.toLowerCase() === eu);
}

/**
 * A minha tela está no ar **ou começando**. É o que o botão de compartilhar precisa saber: só
 * com o `sharingScreen` do roster, ele oferecia "Compartilhar tela" com a caixa do sistema
 * aberta, e a segunda escolha sumia sem aviso (emenda de 2026-12-22). A que falhou não conta.
 */
export function minhaTelaEmCurso(s: Pick<VoiceState, "shares" | "localId" | "participants">): boolean {
  const minha = minhaTela(s.shares, s.localId);
  if (minha !== undefined) return minha.phase !== "failed";
  return s.participants.some((p) => p.identityId === s.localId && p.sharingScreen);
}

/** Substitui UMA transmissão da lista, deixando as outras intactas. */
function comTela(
  shares: readonly ActiveShare[],
  sessionId: string,
  patch: (s: ActiveShare) => ActiveShare,
): ActiveShare[] {
  return shares.map((s) => (s.sessionId === sessionId ? patch(s) : s));
}

const IDLE = {
  channelId: null,
  communityId: null,
  localId: null,
  stage: "connecting" as VoiceStage,
  motivoDaFalha: null as string | null,
  participants: [] as VoiceParticipant[],
  expanded: false,
  // §9, 2.3.2 — o tile fixado como principal. Da chamada: morre com ela.
  fixadoId: null as string | null,
  shares: [] as ActiveShare[],
  shareSessionId: null,
  capturaDaTela: CAPTURA_LIVRE,
  cameraPendente: false,
  erroDeCamera: null,
  erroDeMicrofone: null as string | null,
  cameraSeq: 0,
  telaSeq: 0,
  consentRequest: null,
  mudoImposto: false,
  // §17.5 (emenda de 2026-08-28) — Modo Música. Estado da chamada: morre com ela.
  musicaAtiva: false,
  musicaPendente: false,
  musicaErro: null as string | null,
  mudoPelaMusica: false,
  // §16.4 — a fila é da chamada: morre com ela, como a música.
  fila: null as {
    channelId: string;
    open: boolean;
    items: Array<{ keyHex: string; queuedAt: number }>;
    turn: { keyHex: string; endsAt: number } | null;
  } | null,
  motivoDaFila: null as string | null,
  avisoDaFila: null as string | null,
  lugarNaFilaAntes: false,
  /**
   * Fica preenchido junto com a tela que explica, que preserva `channelId`/`communityId`/`localId`
   * de propósito para poder dizer de qual chamada fala.
   *
   * Existe porque a reentrada de B43 olhava só esses três ids: um `epoch` posterior — de
   * outro reinício qualquer — apagava a explicação e mandava `voice.join` contra um canal que
   * o host tinha acabado de encerrar.
   */
  semChamada: null as SemChamada | null,
};

/**
 * §20.1 — o desfecho NOMEADO de um `voice.join` que não saiu. O `.catch(() => failed)` que
 * existia descartava o código da recusa: `E_PERMISSION_DENIED` do host e o
 * `NotAllowedError` do sistema apareciam na tela como a mesma frase genérica de conexão —
 * e mandavam a pessoa clicar "Tentar novamente" contra uma recusa que não ia mudar.
 */
export function motivoDaEntrada(e: unknown): string {
  // A captura do microfone falha com `DOMException` (`name`), não com código de §20.2. Mas a
  // recusa do host chega como `IpcCommandError`, que TAMBÉM tem `name` — e por isso vem
  // primeiro. Na ordem inversa, até 2026-12-01, toda recusa nomeada (permissão, host fora,
  // comunidade encerrada) aparecia como "Não foi possível ligar o microfone".
  if (!(e instanceof IpcCommandError)) {
    const nome = (e as { name?: string } | null)?.name;
    if (typeof nome === "string" && nome !== "") return motivoDoErroDeMicrofone(e);
  }
  switch (codigoDoErro(e)) {
    case "E_HOST_UNAVAILABLE":
      return "Sem conexão com quem hospeda a comunidade.";
    case "E_PERMISSION_DENIED":
      return "Você não tem permissão para falar neste canal.";
    case "E_CHANNEL_NOT_VOICE":
      return "Este canal não é de voz.";
    case "E_CHANNEL_NOT_FOUND":
      return "Este canal não existe mais.";
    case "E_COMMUNITY_ENDED":
      return "Esta comunidade foi encerrada.";
    // §17.4 (emenda de 2026-12-01, B38) — o limite que quem administra escolheu (§6.6).
    case "E_CHANNEL_FULL":
      return "O canal está cheio: chegou ao limite de participantes que quem administra definiu.";
    // As três recusas de elegibilidade de §17.4 caíam na frase genérica de conexão e
    // mandavam a pessoa tentar de novo contra uma recusa que não muda com nova tentativa.
    case "E_TIMED_OUT":
      return "Você está em timeout nesta comunidade e não pode entrar na chamada até ele acabar.";
    case "E_BANNED":
      return motivoDaRecusa("E_BANNED");
    case "E_NOT_MEMBER":
      return "Você não é mais membro desta comunidade.";
    default:
      return "Não foi possível conectar à chamada de voz.";
  }
}

/** O que `voice.join` recusa pelo nome (§17.4). O resto é queda: a resposta não veio do host. */
const RECUSAS_DA_ENTRADA = new Set([
  "E_PERMISSION_DENIED",
  "E_CHANNEL_NOT_VOICE",
  "E_CHANNEL_NOT_FOUND",
  "E_COMMUNITY_ENDED",
  "E_CHANNEL_FULL",
  "E_TIMED_OUT",
  "E_BANNED",
  "E_NOT_MEMBER",
]);

/**
 * A entrada que não aconteceu (§11 B7, emenda de 2026-12-01). Contra uma recusa, só adianta
 * insistir com o canal cheio: alguém pode sair a qualquer momento.
 *
 * Recusada uma troca de canal, o host deixa a pessoa no anterior (§17.4, B38), e aquela chamada já
 * foi fechada deste lado. Sem a saída, ela ficava na lista de lá, muda para todos.
 */
function entradaFalhou(e: unknown): void {
  const codigo = codigoDoErro(e);
  const recusada = RECUSAS_DA_ENTRADA.has(codigo);
  void portaDeMalha?.sair().catch(() => undefined);
  useVoiceStore.setState({
    stage: "failed",
    motivoDaFalha: motivoDaEntrada(e),
    semChamada: {
      por: recusada ? "recusa" : "falha",
      adiantaTentar: !recusada || codigo === "E_CHANNEL_FULL",
    },
    participants: [],
  });
}

/**
 * §20.1 — o desfecho nomeado do Modo Música vira frase. Cada ramo diz o que aconteceu e
 * o que a pessoa pode fazer; nenhum deles acusa a plataforma sem que a plataforma seja a
 * causa (emenda de 2026-09-03 — era uma frase só para quatro falhas, e ela mentia).
 */
function motivoDaMusica(erro: string | null | undefined): string | null {
  switch (erro) {
    case "indisponivel":
      return "Modo Música indisponível nesta plataforma. Use Compartilhar tela com o áudio ligado.";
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

export const useVoiceStore = create<VoiceState>()(
  persist(
    (set, get) => ({
      ...IDLE,
      relayDecisionByCommunity: {},
      volumeById: {},
      // Fora do `IDLE` de propósito: `leave` restaura o IDLE, e a preferência de áudio
      // não é estado da chamada que acabou.
      selfMuted: false,
      musicaVolume: 100,
      musicaMutarMic: true,
      selfDeafened: false,
      mudoAntesDeEnsurdecer: false,

      join: (channel, localId) => {
        estadoDosPares.clear();
        set(semOMudoDaMusica);
        // Hex é hex em qualquer caixa: o resto do arquivo compara identidade por
        // `toLowerCase()` (`minhaTela`, `telaComecou`, `cameraDoParChegou`) e esta linha
        // era a exceção. Um `localId` que chegasse com caixa diferente da do roster punha
        // a identidade local DUAS vezes na grade — o próprio tile e o "outro" que é ele.
        const eu = localId.toLowerCase();
        const others = (channel.voiceParticipantIds ?? []).filter(
          (id) => id.toLowerCase() !== eu,
        );
        const participants: VoiceParticipant[] = others.map((identityId) => ({
          identityId,
          speaking: false,
          muted: false,
          deafened: false,
          cameraOn: false,
          sharingScreen: false,
          connectionToMe: "ok" as MeshStatus,
        }));

        // Entrar em outra chamada (ou na mesma, pelo clique) encerra a espera pela volta.
        const minha = abandonarEntrada();

        // A câmera e a tela da chamada ANTERIOR não sobrevivem a esta. `malha.entrar()`
        // limpa o próprio estado (fecha as conexões, zera o vídeo local), mas quem possui
        // os DISPOSITIVOS é a captura, e ela não fica sabendo pelo store trocar de canal —
        // o mesmo motivo pelo qual `leave` desliga as duas explicitamente. Sem isto,
        // trocar de canal com a câmera ligada deixava a luz acesa transmitindo para
        // ninguém, e a tela continuava sendo capturada pelo SO.
        void portaDeCamera?.desligar().catch(() => undefined);
        void portaDeTela?.parar().catch(() => undefined);

        // Sem porta não há chamada: o estado fica em `connecting` e é honesto sobre isso.
        // Com porta, quem tira de `connecting` é o par conectando de verdade.
        void entrarNaMalha({ communityId: channel.communityId, channelId: channel.id, localId }, {
          channelId: channel.id,
          communityId: channel.communityId,
          localId,
          stage: "connecting",
          motivoDaFalha: null,
          // Entrar de novo desfaz a recusa ou o encerramento anterior: a explicação sai com ele.
          semChamada: null,
          participants,
          // Entrar mostra a grade (§9, 2.3) — por cima do conteúdo, que
          // continua o canal de texto que estava aberto (§4).
          expanded: true,
          shares: [],
          shareSessionId: null,
          capturaDaTela: CAPTURA_LIVRE,
          cameraPendente: false,
          erroDeCamera: null,
          erroDeMicrofone: null,
          musicaAtiva: false,
          musicaPendente: false,
          musicaErro: null,
          fila: null,
          motivoDaFila: null,
          avisoDaFila: null,
          lugarNaFilaAntes: false,
          cameraSeq: 0,
          telaSeq: 0,
          consentRequest: null,
        })?.catch((e) => {
          if (minha === geracaoDaEntrada) entradaFalhou(e);
        });
      },

      retryJoin: () => {
        const { channelId, communityId, localId, cameraSeq, telaSeq, lugarNaFilaAntes, fila } = get();
        if (channelId === null || communityId === null || localId === null) return;
        const minha = abandonarEntrada();
        set(semOMudoDaMusica);
        /*
         * §17.2/§17.5 — **a reentrada nasce sem mídia, e a tela precisa dizer isso.**
         *
         * `malha.entrar()` começa por `#limparEstado()`: as conexões são fechadas, o vídeo
         * local é zerado, a mistura é encerrada. O transporte volta limpo — e o store não
         * voltava. Ficava `cameraOn: true` sobre uma câmera que não chega a par nenhum,
         * `musicaAtiva: true` sobre uma mistura que não existe mais, e a transmissão de
         * tela congelada numa sessão que o host já esqueceu.
         *
         * Restaurar é gesto de quem está na chamada, não adivinhação daqui: ligar a câmera
         * de volta pediria a permissão do sistema outra vez, e ressuscitar a música pediria
         * outra captura de áudio. O que se deve é apagar honestamente.
         */
        void portaDeCamera?.desligar().catch(() => undefined);
        void portaDeTela?.parar().catch(() => undefined);
        // **O roster ANTIGO não sobrevive à sessão antiga**: seriam pessoas de uma sessão que o
        // host já esqueceu, desenhadas como se estivessem na chamada. O novo chega pelo
        // `voice.join` (`aplicarRoster`), como em toda entrada; até lá, quem está na chamada é
        // quem a está refazendo.
        void entrarNaMalha({ communityId, channelId, localId }, {
          stage: "connecting",
          motivoDaFalha: null,
          semChamada: null,
          erroDeMicrofone: null,
          erroDeCamera: null,
          cameraPendente: false,
          musicaAtiva: false,
          musicaPendente: false,
          musicaErro: null,
          shares: [],
          shareSessionId: null,
          capturaDaTela: CAPTURA_LIVRE,
          cameraSeq: cameraSeq + 1,
          telaSeq: telaSeq + 1,
          // §16.4 (B48) — a fila desenhada era a da sessão antiga. Ela some até a reconsulta
          // da entrada trazer a de agora, e é essa que decide se o lugar se perdeu.
          fila: null,
          motivoDaFila: null,
          avisoDaFila: null,
          lugarNaFilaAntes: lugarNaFilaAntes || estouNaFila(fila, localId),
        })?.catch((e) => {
          if (minha === geracaoDaEntrada) entradaFalhou(e);
        });
      },

      leave: () => {
        estadoDosPares.clear();
        limparTodosTimeoutsDeTela();
        // A luz da câmera não sobrevive à chamada. `sair()` derruba a malha, mas quem possui
        // o dispositivo é a captura — e ela não fica sabendo pelo estado ir para IDLE.
        void portaDeCamera?.desligar().catch(() => undefined);
        // Nem a da tela, pela mesma razão e com um agravante: a captura de tela leva o
        // áudio do sistema junto, e o indicador de gravação do SO fica aceso sobre uma
        // sessão que acabou. Sem porta de malha (teste, Storybook) nada mais pararia.
        void portaDeTela?.parar().catch(() => undefined);
        void portaDeMalha?.sair().catch(() => undefined);
        abandonarEntrada();
        set((state) => ({ ...IDLE, ...semOMudoDaMusica(state) }));
      },

      perdeuOHost: () => {
        const st = get();
        if (st.channelId === null || st.communityId === null || st.localId === null) return false;
        if (st.semChamada !== null) return false;
        abandonarEntrada();
        // A mídia local morre com a sessão (§17.5 item 1): a malha fecha, e câmera, tela e
        // música nascem desligadas na volta, como em toda reentrada (item 3).
        limparTodosTimeoutsDeTela();
        void portaDeCamera?.desligar().catch(() => undefined);
        void portaDeTela?.parar().catch(() => undefined);
        void portaDeMalha?.sair().catch(() => undefined);
        set((state) => ({
          ...semOMudoDaMusica(state),
          stage: "reconnecting" as VoiceStage,
          motivoDaFalha: null,
          erroDeMicrofone: null,
          erroDeCamera: null,
          cameraPendente: false,
          musicaAtiva: false,
          musicaPendente: false,
          musicaErro: null,
          shares: [],
          shareSessionId: null,
          capturaDaTela: CAPTURA_LIVRE,
          cameraSeq: state.cameraSeq + 1,
          telaSeq: state.telaSeq + 1,
          fixadoId: null,
          // Quem estava na chamada estava numa sessão que o host não tem mais: até a volta,
          // a grade mostra só quem está reconectando, como no `retryJoin`.
          participants: state.participants
            .filter((p) => p.identityId === state.localId)
            .map((p) => ({ ...p, speaking: false, cameraOn: false, sharingScreen: false, connectionToMe: "ok" as MeshStatus })),
          fila: null,
          motivoDaFila: null,
          avisoDaFila: null,
          lugarNaFilaAntes: state.lugarNaFilaAntes || estouNaFila(state.fila, state.localId),
        }));
        get().voltarAChamada();
        return true;
      },

      voltarAChamada: () => {
        const { stage, channelId, communityId, localId } = get();
        if (stage !== "reconnecting" || channelId === null || communityId === null || localId === null) return;
        if (voltaEmCurso) {
          voltaPedidaDeNovo = true;
          return;
        }
        voltaEmCurso = true;
        voltaPedidaDeNovo = false;
        const minha = geracaoDaEntrada;
        const tentativa = entrarNaMalha({ communityId, channelId, localId }, {}) ?? Promise.resolve();
        void tentativa
          .then(() => {
            if (minha !== geracaoDaEntrada) return;
            // A grade sai de "Reconectando" para o caminho normal da entrada: o par que
            // conectar (ou o roster de quem está sozinho) leva a `connected`.
            if (get().stage === "reconnecting") set({ stage: "connecting" });
          })
          .catch((e: unknown) => {
            if (minha !== geracaoDaEntrada || get().stage !== "reconnecting") return;
            if (falhaPassageira(e)) return;
            // Recusa que nova tentativa não muda: a espera acaba, com o motivo na tela.
            entradaFalhou(e);
          })
          .finally(() => {
            if (minha !== geracaoDaEntrada) return;
            voltaEmCurso = false;
            if (voltaPedidaDeNovo) get().voltarAChamada();
          });
      },

      configurarVoz: (porta) => {
        portaDeMalha = porta;
      },

      aplicarRoster: (participantes) => {
        // Sem chamada, o roster é da sessão de antes, e o host ainda pode publicá-la até saber da
        // saída. Aplicado, ele povoava a sala que recusou a pessoa e, sozinho, a dava por conectada.
        if (get().semChamada !== null) return;
        set((state) => {
          const local = state.localId;
          const euHex = local?.toLowerCase() ?? null;
          const sozinho =
            participantes.length === 1 && participantes[0]?.keyHex.toLowerCase() === euHex;
          // §17.4 (emenda de 2026-08-28) — o `muted` do host a meu respeito é o eco do que contei ou
          // uma imposição dele. É imposição se não contei nada, e continua sendo até ele dizer que
          // não: o mudo próprio que vier por cima não a esconde.
          const doHost = participantes.find((p) => p.keyHex.toLowerCase() === euHex)?.muted ?? false;
          const contei = state.selfMuted && !state.musicaAtiva;
          // §9, 2.3.2 — quem estava fixado saiu da chamada: o destaque volta para a
          // grade, senão a área grande ficaria reservada a alguém que não está mais lá.
          const fixadoContinua =
            state.fixadoId !== null &&
            participantes.some(
              (p) => p.keyHex.toLowerCase() === state.fixadoId?.toLowerCase(),
            );
          return {
            mudoImposto: doHost && (state.mudoImposto || !contei),
            fixadoId: fixadoContinua ? state.fixadoId : null,
            stage:
              sozinho && (state.stage === "connecting" || state.stage === "reconnecting" || state.stage === "failed")
                ? ("connected" as VoiceStage)
                : state.stage,
            // Ficar sozinho porque o outro saiu apaga o "não foi possível conectar": não
            // há mais com quem falhar, e o banner com "Tentar novamente" ofereceria uma
            // retentativa contra ninguém.
            motivoDaFalha: sozinho && state.stage === "failed" ? null : state.motivoDaFalha,
            participants: participantes.map((p) => {
              const anterior = state.participants.find(
                (x) => x.identityId.toLowerCase() === p.keyHex.toLowerCase(),
              );
              const souEu = p.keyHex.toLowerCase() === euHex;
              // O mudo e o ensurdecer DESTA máquina já valem quando o roster chega sem eles: o que
              // ele traz a meu respeito é o eco do que contei, e o primeiro de cada chamada sai
              // antes. Do host vem só o que se soma: quem ele calou aparece calado.
              const muted = (p.muted ?? false) || (souEu && state.selfMuted);
              return {
                identityId: p.keyHex,
                speaking: muted ? false : (p.speaking ?? false),
                muted,
                deafened: souEu ? state.selfDeafened : (p.deafened ?? false),
                // A câmera do PRÓPRIO nó não vem do host: `cameraOn` no roster é o eco do
                // que esta máquina contou por `voice.setSelf`, e entre contar e o eco voltar
                // existe um roster publicado por outro motivo — quem entrou, quem saiu. Ler
                // esse eco como verdade apagaria a própria imagem no meio da chamada, com a
                // câmera acesa e transmitindo. Quem possui o dispositivo responde por ele,
                // pela mesma razão que `connectionToMe` é local logo abaixo.
                cameraOn: souEu ? (anterior?.cameraOn ?? false) : (p.cameraOn ?? false),
                sharingScreen: p.sharing ?? false,
                // O roster é do host e não sabe como ESTA máquina enxerga cada par: o
                // estado da conexão é local e sobrevive à republicação da lista.
                connectionToMe: souEu
                  ? ("ok" as MeshStatus)
                  : (anterior?.connectionToMe ??
                    estadoDosPares.get(p.keyHex.toLowerCase()) ??
                    // Está na sala e a conexão ainda nem abriu: é o que acontece enquanto o
                    // microfone de quem entra não responde. Sem malha não há o que esperar.
                    (portaDeMalha === null ? "ok" : "connecting")),
              };
            }),
          };
        });
        // A imposição corta a trilha que sai (mic + música), e quem a desfaz é o roster mudando de
        // ideia (a vez acabou de chegar), nunca um timer local.
        portaDeMalha?.definirMudoImpositivo?.(get().mudoImposto);
        // Quem ganha a vez no karaokê com o microfone fechado por escolha: o host o abre no roster,
        // e aos outros a pessoa parecia estar no ar. O mudo daqui é o que vale; ele fica sabendo.
        const { localId, selfMuted, musicaAtiva } = get();
        const euNoHost = participantes.find((p) => p.keyHex.toLowerCase() === localId?.toLowerCase());
        if (euNoHost?.muted === false && selfMuted && !musicaAtiva) portaDeMalha?.mudarSelf({ muted: true });
      },

      aplicarEstadoDoPar: (peerHex, estado) => {
        const par = peerHex.toLowerCase();
        if (estado === null) {
          estadoDosPares.delete(par);
          return;
        }
        estadoDosPares.set(par, estado);
        set((state) => ({
          // Um par conectado já basta para a chamada estar de pé; a falha de outro é
          // assimétrica e aparece no tile dele, não na chamada inteira (§9, 2.3).
          //
          // `failed` também volta: o prazo de L-11 é um veredito sobre o que se sabia aos
          // 20 s, não uma sentença. Quando a negociação repetida de §17.4 fecha depois
          // disso, a chamada está de pé — e deixar a tela dizendo que falhou enquanto o
          // áudio já toca é a mesma mentira de "Conectando…" para sempre, ao contrário.
          stage:
            estado === "ok" && (state.stage === "connecting" || state.stage === "reconnecting" || state.stage === "failed")
              ? "connected"
              : state.stage,
          // O motivo da falha não sobrevive à recuperação: o banner sairia com a chamada viva.
          motivoDaFalha:
            estado === "ok" && state.stage === "failed" ? null : state.motivoDaFalha,
          participants: state.participants.map((p) =>
            p.identityId.toLowerCase() === par ? { ...p, connectionToMe: estado } : p,
          ),
        }));
      },

      falhouAoConectar: (motivo) => set({ stage: "failed", motivoDaFalha: motivo }),

      encerradaPeloHost: (motivo, adiantaTentar = true) => {
        // Já não há chamada a encerrar, e a explicação que está na tela é a dela.
        if (get().semChamada !== null) return;
        // §VOZ-12 — o hardware de câmera e tela não pode continuar ligado após encerramento
        // pelo host (kick, ban, canal apagado, community-ended).
        void portaDeCamera?.desligar().catch(() => undefined);
        void portaDeTela?.parar().catch(() => undefined);
        limparTodosTimeoutsDeTela();
        set((state) => {
          const razao = motivo ?? state.motivoDaFalha;
          // Sem motivo é o encerramento limpo de sempre: a chamada some da tela.
          if (razao === null || razao === undefined) return { ...IDLE, ...semOMudoDaMusica(state) };
          // Com motivo, a chamada acaba mas o overlay **fica**: o banner de `stage:"failed"`
          // é a única superfície que carrega o "por quê" (§9, 2.3), e ela vive dentro dele.
          // Zerar tudo faria o usuário ver a chamada evaporar sem explicação — que é o
          // defeito que este caminho existe para corrigir.
          return {
            ...IDLE,
            ...semOMudoDaMusica(state),
            channelId: state.channelId,
            communityId: state.communityId,
            localId: state.localId,
            expanded: state.expanded,
            stage: "failed" as VoiceStage,
            motivoDaFalha: razao,
            semChamada: { por: "encerramento", adiantaTentar },
          };
        });
      },

      caladoPeloHost: () => {
        set((state) => ({
          mudoImposto: true,
          participants: state.participants.map((p) =>
            p.identityId === state.localId ? { ...p, muted: true, speaking: false } : p,
          ),
        }));
        portaDeMalha?.definirMudoImpositivo?.(true);
      },

      toggleMute: () => {
        const eu = get().participants.find((p) => p.identityId === get().localId);
        // Fora da chamada não há participante local: quem responde é a preferência.
        definirMudoProprio(!(eu?.muted ?? get().selfMuted));
      },

      /**
       * Ensurdecer é enforcement **local** nas duas direções: cala a saída de cada par e,
       * por convenção do gênero, também o próprio microfone. Antes nenhuma das duas
       * acontecia — só o ícone e o roster mudavam.
       */
      toggleDeafen: () => {
        const eu = get().participants.find((p) => p.identityId === get().localId);
        const surdo = !(eu?.deafened ?? get().selfDeafened);
        // Ensurdecer implica mudo. Voltar a ouvir devolve o microfone como ele estava: quem já
        // estava mudo continua, e com "segurar para falar" ele só abre com a tecla.
        const mudo = surdo || get().mudoAntesDeEnsurdecer || useSettingsStore.getState().pttAtivo;

        set((state) => ({
          selfDeafened: surdo,
          selfMuted: mudo,
          mudoAntesDeEnsurdecer: surdo && state.selfMuted,
          participants: state.participants.map((p) =>
            p.identityId === state.localId
              ? {
                  ...p,
                  deafened: surdo,
                  muted: mudo || state.mudoImposto,
                  speaking: false,
                }
              : p,
          ),
        }));

        portaDeMalha?.mudarSelf({ deafened: surdo, ...mudoParaOHost(mudo) });
        portaDeMalha?.definirMudo(mudo);
        portaDeMalha?.definirSurdo(surdo);
      },

      /**
       * §17.5 (emenda de 2026-08-28) — ligar/desligar o Modo Música. O estado muda DEPOIS
       * do desfecho (a captura pode recusar — sem loopback, sem permissão, sem sessão),
       * invertendo o otimismo do mute: aqui o desfecho nomeado é o que decide a tela.
       * Com `musicaMutarMic`, ligar a música muta o microfone de uma vez (US-02) — o mudo
       * próprio com mistura cala só a voz, e a música segue.
       */
      toggleMusica: async () => {
        // Um pedido por vez: dois cliques abriam duas capturas, o núcleo recusava a segunda, e
        // a recusa dela apagava a música que a primeira tinha ligado (emenda de 2026-12-22).
        if (get().musicaPendente) return;
        const ligar = !get().musicaAtiva;
        if (ligar) {
          set({ musicaPendente: true, musicaErro: null });
          // O volume salvo é de antes desta malha existir: sem dizê-lo, o controle mostrava um
          // número e a música saía em 100% (emenda de 2026-12-22).
          portaDeMalha?.definirVolumeMusica(get().musicaVolume);
          const r = await portaDeMalha?.definirMusica(true).catch(() => ({ erro: "recusada" as const }));
          // A chamada acabou com o pedido aberto (o fim dela zera a pendência): o que ele
          // trouxe não tem onde tocar.
          if (!get().musicaPendente) {
            if (r?.erro === null) void portaDeMalha?.definirMusica(false).catch(() => undefined);
            return;
          }
          if (r === undefined || r.erro !== null) {
            set({ musicaAtiva: false, musicaPendente: false, musicaErro: motivoDaMusica(r?.erro) });
            return;
          }
          // Quem já estava mudo contou ao host, e com música isso calaria a música também.
          const contei = get().selfMuted && !get().mudoImposto;
          set({ musicaAtiva: true, musicaPendente: false, musicaErro: null });
          if (contei) portaDeMalha?.mudarSelf({ muted: false });
          if (get().musicaMutarMic) fecharPelaMusica();
          return;
        }
        await portaDeMalha?.definirMusica(false);
        if (get().musicaAtiva) musicaParou();
      },

      musicaCaiu: () => {
        if (!get().musicaAtiva && !get().musicaPendente) return;
        void portaDeMalha?.definirMusica(false).catch(() => undefined);
        // Ninguém mexeu no microfone: se ele abre sozinho, a tela diz.
        const abriu = musicaParou();
        set({
          musicaErro:
            "A música parou: o sistema encerrou a captura do som." +
            (abriu ? " Seu microfone está aberto de novo." : ""),
        });
      },

      /** Volume da música, 0–100 como os outros sliders; efeito imediato no grafo. */
      definirMusicaVolume: (volume: number) => {
        set({ musicaVolume: Math.max(0, Math.min(100, volume)) });
        portaDeMalha?.definirVolumeMusica(get().musicaVolume);
      },

      /** Preferência US-02: com a música tocando, fecha ou devolve o microfone na hora. */
      definirMusicaMutarMic: (quer: boolean) => {
        set({ musicaMutarMic: quer });
        if (!get().musicaAtiva) return;
        if (quer) fecharPelaMusica();
        else devolverMicrofone();
      },

      aplicarFila: (fila) => {
        // Fila de OUTRO canal não entra aqui: "voz é uma só", e a fila exibida é a do
        // canal em chamada.
        if (fila.channelId !== get().channelId) return;
        const st = get();
        // §16.4 (B48) — a fila real decide o aviso: quem está nela não perdeu nada (e quem
        // volta a ela apaga a frase); quem tinha lugar antes da queda e não está, perdeu.
        const estou = estouNaFila(fila, st.localId);
        set({
          fila,
          motivoDaFila: null,
          avisoDaFila: estou ? null : st.lugarNaFilaAntes ? AVISO_DE_LUGAR_PERDIDO : st.avisoDaFila,
          lugarNaFilaAntes: false,
        });
        // A vez abre o microfone sozinha. Com a grade à vista o painel da fila diz isso; recolhida,
        // a pessoa está em outro canal e passaria a ser ouvida sem saber (emenda de 2026-12-24).
        const minhaVezChegou =
          fila.turn !== null && fila.turn.keyHex === st.localId && st.fila?.turn?.keyHex !== st.localId;
        if (minhaVezChegou && !st.expanded) {
          const semVoz = st.selfMuted && !st.musicaAtiva;
          useToastStore
            .getState()
            .showToast(
              semVoz ? "É a sua vez no karaokê. Ative o microfone para cantar" : "É a sua vez no karaokê. Seu microfone está aberto",
              "warning",
            );
        }
      },

      entrarNaFila: async () => {
        const { communityId, channelId } = get();
        if (communityId === null || channelId === null) return;
        try {
          await portaDeFila?.entrar({ communityId, channelId });
        } catch (e) {
          // §20.1 — o código vem da fronteira (IpcCommandError); `codigoDoErro` é o
          // extrator canônico — um `(e as {code}).code` solto devolvia undefined para
          // E_UNKNOWN_COMMAND e a mensagem genérica engolia o diagnóstico real.
          const code = codigoDoErro(e);
          set({
            motivoDaFila:
              code === "E_QUEUE_CLOSED"
                ? "A fila está fechada pelo administrador."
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
        try {
          await portaDeFila?.sair({ communityId, channelId });
          // A reconsulta da porta (§15.1 r.5) traz o estado verdadeiro — apagar às cegas
          // aqui escondia a fila real se um `voice.queueChanged` estivesse a caminho.
        } catch {
          // sair é idempotente no host; falha de rede se corrige sozinha no próximo evento
        }
      },

      moderarFila: async ({ action, targetKey, seconds }) => {
        const { communityId, channelId } = get();
        if (communityId === null || channelId === null) return;
        try {
          await portaDeFila?.moderar({ communityId, channelId, action, ...(targetKey !== undefined ? { targetKey } : {}), ...(seconds !== undefined ? { seconds } : {}) });
          set({ motivoDaFila: null });
        } catch (e) {
          const code = codigoDoErro(e);
          set({ motivoDaFila: code === "E_PERMISSION_DENIED" ? "Só quem pode moderar a voz comanda a fila." : "Não foi possível comandar a fila agora." });
        }
      },

      configurarFila: (porta) => {
        portaDeFila = porta;
      },

      aplicarPTT: (pressionado) => {
        // A tecla manda no mudo PRÓPRIO. A linha da chamada junta o do host: comparada com ela,
        // soltar a tecla fora da vez no karaokê não fechava nada, e a vez chegava com o microfone
        // aberto.
        if (get().selfMuted === pressionado) definirMudoProprio(!pressionado);
      },

      consultarFluxos: () => portaDeMalha?.fluxosParaGravacao() ?? null,

      /**
       * §17.2/§9 (2.3.2) — a câmera é **efetiva**, não ícone. Eram três coisas e nenhuma
       * acontecia: capturar o dispositivo, pôr a trilha na malha e contar ao host.
       *
       * Ligar e desligar não são simétricos, e não é descuido:
       *
       * - **Desligar** é meu e não falha — a trilha é desta máquina. O estado desce na hora.
       * - **Ligar** pode ser negado pelo sistema, e por isso o `cameraOn` só sobe depois de
       *   haver imagem (A25, confirma-depois-desenha). O contrário acenderia o ícone do
       *   outro lado sobre uma câmera que nunca abriu.
       */
      toggleCamera: () => {
        const state = get();
        // Dois cliques enquanto o diálogo de permissão está aberto abririam duas capturas.
        if (state.cameraPendente) return;
        const eu = state.participants.find((p) => p.identityId === state.localId);
        const ligando = !(eu?.cameraOn ?? false);

        if (!ligando) {
          set((s) => ({
            erroDeCamera: null,
            cameraSeq: s.cameraSeq + 1,
            participants: s.participants.map((p) =>
              p.identityId === s.localId ? { ...p, cameraOn: false } : p,
            ),
          }));
          portaDeMalha?.mudarSelf({ cameraOn: false });
          void portaDeCamera?.desligar().catch(() => undefined);
          return;
        }

        set({ cameraPendente: true, erroDeCamera: null });
        // Sem porta a câmera fica **pendente**, e é honesto: não há captura para acontecer,
        // e desenhar a imagem seria simular o que §83 tirou da tela. Mesma postura de
        // `join`, que sem malha fica em `connecting`.
        void portaDeCamera
          ?.ligar()
          .then(({ erro }) => {
            if (get().channelId === null || !get().cameraPendente) {
              set({ cameraPendente: false, erroDeCamera: null });
              return;
            }
            if (erro !== null) {
              set({ cameraPendente: false, erroDeCamera: erro });
              return;
            }
            set((s) => ({
              cameraPendente: false,
              erroDeCamera: null,
              cameraSeq: s.cameraSeq + 1,
              participants: s.participants.map((p) =>
                p.identityId === s.localId ? { ...p, cameraOn: true } : p,
              ),
            }));
            // O host publica no roster, e é isso que acende o ícone do outro lado. Depois
            // da imagem, nunca antes.
            portaDeMalha?.mudarSelf({ cameraOn: true });
          })
          .catch(() => set({ cameraPendente: false, erroDeCamera: "Não foi possível ligar a câmera." }));
      },

      configurarCamera: (porta) => {
        portaDeCamera = porta;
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

      microfoneCaiu: (motivo) => set({ erroDeMicrofone: motivo }),

      cameraDoParChegou: (peerHex) =>
        set((state) => ({
          cameraSeq: state.cameraSeq + 1,
          participants: state.participants.map((p) =>
            p.identityId.toLowerCase() === peerHex.toLowerCase() ? { ...p, cameraOn: true } : p,
          ),
        })),

      telaDoParChegou: (_peerHex) =>
        set((state) => ({
          telaSeq: state.telaSeq + 1,
        })),

      setExpanded: (expanded) => {
        // §11 B7 — quem pediu para entrar já leu por que não entrou, e não há chamada para levar ao
        // painel. O encerramento, que chega sem ninguém pedir, espera lá até ser fechado.
        const por = get().semChamada?.por;
        if (!expanded && (por === "recusa" || por === "falha")) get().leave();
        else set({ expanded });
      },

      /**
       * §9, 2.3.2 — fixar/desfixar o tile principal.
       *
       * Fixar também EXPANDE a grade: o efeito de fixar é ocupar a área grande, e
       * pedir isso com a chamada recolhida não teria onde acontecer.
       */
      alternarFixado: (identityId) =>
        set((state) => ({
          fixadoId: state.fixadoId === identityId ? null : identityId,
          expanded: state.fixadoId === identityId ? state.expanded : true,
        })),

      setVolume: (identityId, volume) => {
        set((state) => ({
          volumeById: { ...state.volumeById, [identityId]: volume },
        }));
        // O estado primeiro, o efeito depois: quem aplica lê o volume corrente do store.
        portaDeMalha?.definirVolume(identityId, volume);
      },

      setParticipantMuted: (identityId, muted) => {
        // Otimista, como o volume: o ícone responde ao clique e o roster do host é quem
        // confirma (ou desfaz, se a permissão não estiver lá).
        set((state) => ({
          participants: state.participants.map((p) =>
            p.identityId.toLowerCase() === identityId.toLowerCase()
              ? { ...p, muted, speaking: muted ? false : p.speaking }
              : p,
          ),
        }));
        // O efeito de verdade (§17.4 L-12): o host marca o roster, e o cliente do alvo
        // corta a própria trilha ao lê-lo. Recusa (`E_PERMISSION_DENIED`) não precisa de
        // tratamento aqui — o roster seguinte devolve o estado que vale.
        void portaDeMalha?.mutarParticipante?.(identityId, muted).catch(() => undefined);
      },

      configurarTela: (porta) => {
        portaDeTela = porta;
      },

      /**
       * §17.5 — começar a apresentar. A ordem de `T-41` mora na estrela (`live/tela.ts`):
       * o host decide, o núcleo cunha o `captureToken`, o main o verifica, e só então a
       * tela é capturada. Aqui só o estado que a UI lê.
       *
       * `starting` é honesto: a sessão existe no host e a captura ainda não voltou. Quem a
       * tira de `starting` é a captura de verdade, não um temporizador.
       */
      startShare: (a) => {
        const state = get();
        if (!state.channelId || !state.communityId || !state.localId) return;
        // §17.5, 2026-08-26 — o canal aceita várias transmissões; o que não se repete é a
        // MINHA, porque a captura de tela desta instalação é uma só (`E_ALREADY_SHARING`).
        const minha = minhaTela(state.shares, state.localId);
        // A que falhou não ocupa a vez: é o cartão do erro, sem sessão nem captura por trás.
        // Barrada por ele, a escolha feita no seletor sumia sem aviso (emenda de 2026-12-22).
        if (minha?.phase === "failed") {
          get().stopShare();
          get().startShare(a);
          return;
        }
        if (minha !== undefined) return;
        const quality = a?.quality ?? "balanced";
        const tentativa = ++tentativaDeTela;
        ultimoPedidoDeTela = {
          kind: a?.kind ?? "screen",
          sourceId: a?.sourceId ?? null,
          audio: a?.audio === true,
        };

        set({
          shares: [
            ...state.shares,
            {
              // O id só existe depois que o host responde; até lá quem identifica a minha
              // é a minha chave (`minhaTela`).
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
                shares: comTela(s.shares, minha.sessionId, (t) => ({
                  ...t,
                  sessionId,
                  phase: "live" as SharePhase,
                  sourceLabel,
                  comAudio,
                })),
                // §17.5 — o que a fonte escolheu entregar, antes de qualquer restrição
                // nossa. É o ponto de partida que os controles de captura mostram.
                capturaDaTela: portaDeTela?.perfilDeCaptura() ?? CAPTURA_LIVRE,
                participants: s.participants.map((p) =>
                  p.identityId === s.localId ? { ...p, sharingScreen: true } : p,
                ),
              };
            });
          })
          .catch((e: unknown) => {
            if (tentativa !== tentativaDeTela) return;
            // Desistir na caixa do sistema não é falha, e só isso fica calado: toda outra
            // recusa diz o motivo (emenda de 2026-12-22).
            const motivo = motivoDaFalhaDeCaptura(e);
            if (motivo === null) {
              set((s) => ({
                shares: s.shares.filter((t) => minhaTela([t], s.localId) === undefined),
                shareSessionId: null,
              }));
              return;
            }
            get().telaFalhou(motivo);
          });
      },

      stopShare: () => {
        tentativaDeTela += 1;
        void portaDeTela?.parar().catch(() => undefined);
        set((state) => ({
          telaSeq: state.telaSeq + 1,
          // Só a minha sai; a tela de quem mais estiver apresentando continua.
          shares: state.shares.filter((s) => minhaTela([s], state.localId) === undefined),
          shareSessionId: null,
          capturaDaTela: CAPTURA_LIVRE,
          participants: state.participants.map((p) =>
            p.identityId === state.localId ? { ...p, sharingScreen: false } : p,
          ),
        }));
      },

      /**
       * §15.4 papel **apresentador** (emenda de 2026-08-26): o teto de banda com que a
       * MINHA tela sai. Antes o comando era do espectador, e isso punha a conta no bolso
       * alheio — 8 espectadores pedindo `high` são 20 Mbps de subida na máquina de quem
       * transmite, que não tinha como recusar.
       *
       * O estado local só muda quando o host aceita: anunciar "Baixa" e continuar
       * transmitindo em alta seria o `F-08` de volta, agora do outro lado. Espectador que
       * chame isto é recusado no host com `E_PERMISSION_DENIED` e não vê nada mudar.
       */
      setQuality: (quality) => {
        const { shareSessionId, shares, localId } = get();
        // Só existe perfil a definir na transmissão que EU apresento (§17.5).
        if (shareSessionId === null || minhaTela(shares, localId) === undefined) return;
        void portaDeTela
          ?.definirQualidade(shareSessionId, quality)
          .then((applied) => {
            if (applied) set((s) => ({ shares: comTela(s.shares, shareSessionId, (t) => ({ ...t, quality })) }));
          })
          .catch(() => undefined);
      },

      /**
       * §17.5 — resolução e taxa de quadros da CAPTURA. Não passa pelo host e não tem RPC:
       * é `applyConstraints` sobre a trilha desta máquina, do mesmo jeito que `track.enabled`
       * é o mudo efetivo de §17.4 L-12. Quem possui o dispositivo decide o que sai dele.
       *
       * O que volta para o estado é o que a trilha ficou entregando (`getSettings`), não o
       * que foi pedido — uma fonte pode aproximar ou ignorar a restrição, e mostrar "720p"
       * porque foi o que pedimos seria inventar medida.
       */
      definirCaptura: (patch) => {
        const { shares, localId, capturaDaTela } = get();
        if (minhaTela(shares, localId) === undefined) return;
        const pedido: PerfilDeCaptura = {
          height: patch.height === undefined ? capturaDaTela.height : patch.height,
          frameRate: patch.frameRate === undefined ? capturaDaTela.frameRate : patch.frameRate,
        };
        void portaDeTela
          ?.definirCaptura(pedido)
          .then((efetivo) => set({ capturaDaTela: efetivo }))
          .catch(() => undefined);
      },

      /**
       * §17.5 — o único controle de quem ASSISTE, e desde a emenda de 2026-12-07 (B37) ele
       * controla o custo e não só a imagem. Ocultar é `share.leave`: esta máquina sai da
       * audiência, quem apresenta para de enviar a ela, e o download e a decodificação
       * daquela tela vão a zero. Mostrar é `share.join` de novo, com o caminho de quem
       * entra: "Preparando…" até a imagem voltar a chegar, e o prazo de início valendo.
       *
       * Antes era só exibição local, e a trilha continuava chegando. Com várias telas no
       * canal, quem assiste pagava todas sem poder recusar nenhuma — e o canal não tem teto
       * de transmissões, pela mesma razão de §90: nenhum número mede a máquina de quem
       * assiste. Quem paga decide, como quem apresenta decide o perfil.
       *
       * Continua **não** sendo `share.setQuality`: esse é o teto de banda que quem apresenta
       * escolhe para a transmissão inteira, e não é deste botão. Os outros espectadores não
       * são afetados; o que quem apresenta vê é a audiência real, com uma máquina a menos.
       */
      alternarVideoRecebido: (sessionId) => {
        const state = get();
        const alvo = state.shares.find((s) => s.sessionId === sessionId);
        if (alvo === undefined) return;
        // Quem apresenta não oculta a própria conferência: não há audiência de que sair.
        const eu = state.localId?.toLowerCase();
        if (eu !== undefined && alvo.presenterId.toLowerCase() === eu) return;

        if (!alvo.oculto) {
          // O prazo de início é de quem espera imagem; quem acabou de recusá-la não espera.
          cancelarTimeoutDeInicio(sessionId);
          set((s) => ({
            shares: comTela(s.shares, sessionId, (t) => ({ ...t, oculto: true })),
          }));
          void portaDeTela?.deixarDeAssistir(sessionId).catch(() => undefined);
          return;
        }

        // Mostrar de novo é entrar de novo — e quem entra espera a imagem chegar.
        agendarTimeoutDeInicio(sessionId);
        set((s) => ({
          shares: comTela(s.shares, sessionId, (t) => ({
            ...t,
            oculto: false,
            phase: "starting" as SharePhase,
            espera: null,
            motivoDaFalha: null,
          })),
        }));
        void portaDeTela
          ?.assistir(sessionId)
          .then(({ erro }) => {
            if (erro !== null) get().telaFalhou(erro, sessionId);
          })
          .catch(() => get().telaFalhou("Não foi possível entrar na transmissão.", sessionId));
      },

      retryShare: (sessionId) => {
        const { shares, localId } = get();
        const alvo =
          sessionId === undefined
            ? minhaTela(shares, localId)
            : shares.find((s) => s.sessionId === sessionId);
        if (alvo === undefined) return;

        if (localId !== null && alvo.presenterId.toLowerCase() === localId.toLowerCase()) {
          get().stopShare();
          // A MESMA fonte, não "uma do mesmo tipo": tentar de novo repete o pedido inteiro.
          get().startShare({ quality: alvo.quality, ...ultimoPedidoDeTela });
          return;
        }

        // Espectador: o que falhou foi o meu `share.join`. Repetir a captura de outra
        // pessoa não é algo que este botão possa — nem deva — fazer.
        const id = alvo.sessionId;
        agendarTimeoutDeInicio(id);
        set((s) => ({
          shares: comTela(s.shares, id, (t) => ({
            ...t,
            phase: "starting" as SharePhase,
            espera: null,
            motivoDaFalha: null,
          })),
        }));
        void portaDeTela
          ?.assistir(id)
          .then(({ erro }) => {
            if (erro !== null) get().telaFalhou(erro, id);
          })
          .catch(() => get().telaFalhou("Não foi possível entrar na transmissão.", id));
      },

      telaComecou: ({ sessionId, presenterKey, channelId }) =>
        set((state) => {
          if (state.channelId !== channelId) return {};
          const eu = state.localId?.toLowerCase();
          const apresentador = presenterKey.toLowerCase();
          // O próprio `share.started` volta para quem começou: o estado dele já está de pé
          // e sobrescrevê-lo apagaria o `sourceLabel` que só esta máquina conhece. O que
          // falta é o id, que só o host sabe.
          if (eu !== undefined && apresentador === eu) {
            return {
              telaSeq: state.telaSeq + 1,
              shareSessionId: sessionId,
              shares: state.shares.map((s) =>
                s.presenterId.toLowerCase() === eu ? { ...s, sessionId } : s,
              ),
            };
          }
          // Reentrega do mesmo `share.started` (§16.3 é at-most-once, mas nada proíbe
          // repetir) não pode duplicar a transmissão na lista.
          if (state.shares.some((s) => s.sessionId === sessionId)) return {};
          agendarTimeoutDeInicio(sessionId);
          return {
            telaSeq: state.telaSeq + 1,
            shares: [
              ...state.shares,
              {
                sessionId,
                presenterId: presenterKey,
                channelId,
                viewerCount: 0,
                quality: "balanced" as ShareQuality,
                phase: "starting" as SharePhase,
                sourceLabel: "",
                // Selo de quem apresenta; para a transmissão de outro é sempre `false`.
                comAudio: false,
                motivoDaFalha: null,
                saude: [],
                oculto: false,
              },
            ],
            participants: state.participants.map((p) =>
              p.identityId.toLowerCase() === apresentador ? { ...p, sharingScreen: true } : p,
            ),
            // A grade **não** abre aqui: neste instante quem compartilha ainda está escolhendo
            // a fonte, e pode desistir. Ela abre quando há imagem, em `telaChegou` (emenda de
            // 2026-12-22).
          };
        }),

      /**
       * A imagem chegou (§17.5, emenda de 2026-12-22). Abre a grade **na primeira vez**: a
       * trilha se anuncia de novo depois de cada "Mostrar" e de cada queda de rede, e reabrir
       * a chamada de quem a recolheu para ler um canal seria tomar a tela dela.
       */
      telaChegou: (sessionId) => {
        cancelarTimeoutDeInicio(sessionId);
        set((state) => {
          const tela = state.shares.find((s) => s.sessionId === sessionId);
          if (tela === undefined) return {};
          return {
            shares: comTela(state.shares, sessionId, (s) => ({
              ...s,
              phase: "live" as SharePhase,
              chegou: true,
              espera: null,
            })),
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
        const eraMinha = state.shareSessionId === sessionId;
        // A minha já falhou, e este é o encerramento que a própria falha pediu ao host. O
        // cartão com o motivo fica até a pessoa tentar de novo ou sair da chamada.
        if (encerrada.phase === "failed" && minhaTela([encerrada], state.localId) !== undefined) {
          set({
            telaSeq: state.telaSeq + 1,
            shareSessionId: null,
            participants: state.participants.map((p) =>
              p.identityId === state.localId ? { ...p, sharingScreen: false } : p,
            ),
          });
          return;
        }
        // **A sessão pode ter sido encerrada pelo HOST** — ban, kick, canal apagado, sweep
        // (§17.5/§18.1). Se eu era quem apresentava, limpar só o estado deixaria a captura
        // viva: a luz de "compartilhando tela" do sistema continuaria acesa, transmitindo
        // para uma sessão que não existe mais. Quem para a captura é a estrela.
        if (eraMinha) void portaDeTela?.parar().catch(() => undefined);
        const restantes = state.shares.filter((s) => s.sessionId !== sessionId);
        const apresentador = encerrada.presenterId.toLowerCase();
        set({
          telaSeq: state.telaSeq + 1,
          shares: restantes,
          // Só o que era meu é limpo; a tela de outra pessoa segue viva com o estado dela.
          ...(eraMinha ? { shareSessionId: null, capturaDaTela: CAPTURA_LIVRE } : {}),
          // O ícone do tile é de quem apresenta: só apaga se ELE não estiver mais em
          // nenhuma das transmissões restantes.
          participants: state.participants.map((p) =>
            p.identityId.toLowerCase() === apresentador &&
            !restantes.some((s) => s.presenterId.toLowerCase() === apresentador)
              ? { ...p, sharingScreen: false }
              : p,
          ),
        });
      },

      telaMudouEspectadores: ({ sessionId, viewerCount }) =>
        set((state) => ({ shares: comTela(state.shares, sessionId, (s) => ({ ...s, viewerCount })) })),

      // `share.health` é só ao apresentador (RT-08): a saúde é sempre da MINHA transmissão.
      telaMediuSaude: (viewers) =>
        set((state) => {
          const minha = minhaTela(state.shares, state.localId);
          if (minha === undefined) return {};
          return { shares: comTela(state.shares, minha.sessionId, (s) => ({ ...s, saude: [...viewers] })) };
        }),

      telaFalhou: (motivo, sessionId) =>
        set((state) => {
          // Sem id, a falha é da MINHA — é o caminho de quem tentou apresentar e não
          // conseguiu, que acontece antes de o host devolver um id.
          const alvo = sessionId ?? minhaTela(state.shares, state.localId)?.sessionId;
          if (alvo === undefined) return {};
          cancelarTimeoutDeInicio(alvo);
          if (!state.shares.some((s) => s.sessionId === alvo)) return {};
          return {
            shares: comTela(state.shares, alvo, (s) => ({
              ...s,
              phase: "failed" as SharePhase,
              motivoDaFalha: motivo,
            })),
          };
        }),

      pedirConsentimento: (request) => set({ consentRequest: request }),

      respondConsent: (accept, remember) => {
        const state = get();
        const communityId = state.consentRequest?.communityId ?? state.communityId;
        if (communityId !== null) {
          void portaDeMalha?.responderConsentimento?.({ communityId, accept, remember }).catch(() => undefined);
        }
        set((s) => {
          if (communityId === null) return { consentRequest: null };
          return {
            consentRequest: null,
            relayDecisionByCommunity: remember
              ? { ...s.relayDecisionByCommunity, [communityId]: accept }
              : s.relayDecisionByCommunity,
          };
        });
      },

      /* ─── Afinadores de desenvolvimento (§19.1) ─────────────────── */

      devSetPeerMesh: (identityId, status) =>
        set((state) => ({
          participants: state.participants.map((p) =>
            p.identityId === identityId
              ? { ...p, connectionToMe: status, speaking: false }
              : p,
          ),
        })),

      devFailJoin: () => set({ stage: "failed" }),
    }),
    {
      name: "comunidade-p2p:voice",
      version: 1,
      // Sobrevivem ao reload a escolha de repasse (§9, 2.4.1) e a preferência de
      // áudio da barra de usuário (§8, 1.1); a chamada em si é estado do agora.
      partialize: (state) => {
        const { relayDecisionByCommunity, selfDeafened, musicaVolume, musicaMutarMic } = state;
        // O mudo da música é da chamada: guardado, o Uniduni reabria com o microfone fechado.
        const { selfMuted, mudoAntesDeEnsurdecer } = semOMudoDaMusica(state);
        return {
          relayDecisionByCommunity,
          // §8, 1.1 — o estado dos dois botões da barra de usuário sobrevive ao reload:
          // é preferência da instalação, não estado de chamada.
          selfMuted,
          selfDeafened,
          mudoAntesDeEnsurdecer,
          // §17.5 (emenda de 2026-08-28) — preferências do Modo Música; `musicaAtiva` é da
          // chamada e morre com ela.
          musicaVolume,
          musicaMutarMic,
        };
      },
      // §3.6/U-35 — mudo, ensurdecer e as preferências do Modo Música são da máquina; a
      // decisão de repasse é por comunidade, e comunidade é da conta.
      storage: armazenamentoPorConta({
        globais: ["selfMuted", "selfDeafened", "mudoAntesDeEnsurdecer", "musicaVolume", "musicaMutarMic"],
      }),
    },
  ),
);

/* ─── Seletores ──────────────────────────────────────────────────── */

/** Estado da identidade local dentro da chamada (mudo, câmera, …). */
export function useLocalParticipant(): VoiceParticipant | undefined {
  return useVoiceStore((state) =>
    state.participants.find((p) => p.identityId === state.localId),
  );
}

/**
 * §8, 1.1 — o que os dois botões da barra de usuário mostram. Dentro da chamada é o
 * participante local (o host pode ter publicado outra coisa); fora dela, a preferência
 * persistida, que é tudo que existe.
 */
export function useSelfAudio(): { muted: boolean; deafened: boolean } {
  return useVoiceStore(
    useShallow((state) => {
      const eu = state.participants.find((p) => p.identityId === state.localId);
      return {
        muted: eu?.muted ?? state.selfMuted,
        deafened: eu?.deafened ?? state.selfDeafened,
      };
    }),
  );
}

/** Estou na sala deste canal. A tela aberta para dizer por que não entrei não conta (§11 B7). */
const estouNaSala = (state: VoiceState, channelId: string): boolean =>
  state.channelId === channelId && state.semChamada === null;

/** `true` quando a chamada ativa é justamente a deste canal. */
export function useIsInVoiceChannel(channelId: string): boolean {
  return useVoiceStore((state) => estouNaSala(state, channelId));
}

/**
 * Ids de quem está no canal de voz *agora*: o núcleo responde a ocupação
 * (§15.5 `voice.occupancyChanged`), e a chamada em curso sobrepõe — sem isto a
 * lista de canais e a grade discordariam depois que a identidade local entra.
 */
export function useVoiceChannelParticipantIds(channel: Channel): string[] {
  return useVoiceStore(
    useShallow((state) =>
      estouNaSala(state, channel.id)
        ? state.participants.map((p) => p.identityId)
        : (channel.voiceParticipantIds ?? []),
    ),
  );
}

/**
 * Quantas pessoas estão no canal de voz *agora*. Para quem está fora, é o `count` de
 * `voice.occupancyChanged` (§17.6), que é maior que a lista quando a sala passa de cinco —
 * o evento leva só as cinco primeiras chaves. Para quem está dentro, o roster inteiro.
 */
export function useVoiceChannelCount(channel: Channel): number {
  return useVoiceStore((state) =>
    estouNaSala(state, channel.id)
      ? state.participants.length
      : (channel.voiceParticipantCount ?? channel.voiceParticipantIds?.length ?? 0),
  );
}

/**
 * §17.5 — a saúde por espectador, **só para quem apresenta**. É o que `share.health`
 * entrega, e a única leitura de rede que o tile mostra.
 *
 * Substitui `useMyRelayCount`, que contava quantas pessoas esta máquina retransmitia numa
 * árvore que A20 tirou do v1: em estrela ninguém retransmite para ninguém (B26).
 */
export function useShareHealth(): ShareViewerHealthDto[] {
  return useVoiceStore(
    useShallow((state) => minhaTela(state.shares, state.localId)?.saude ?? NO_HEALTH),
  );
}

/** Referência estável para quem não apresenta nada. */
const NO_HEALTH: ShareViewerHealthDto[] = [];
