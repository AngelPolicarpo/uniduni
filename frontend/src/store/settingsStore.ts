import { create } from "zustand";
import type { Agenda } from "../features/dm/agenda";
import { preferenciasDeVideo, type PreferenciasDeVideo } from "../live/distribuicao/banda";
import { persist } from "zustand/middleware";
import { armazenamentoPorConta } from "./persistenciaPorConta";
import { normalizarHex } from "../lib/cor";
import { limitarVolume } from "../live/ganho";
import type { AjudaNasChamadas } from "../ipc/dto";

/**
 * Configurações de conta (§10, 3.1) — dispositivos, notificações e rede.
 *
 * Dispositivos e notificações são preferência de quem usa: persistem. O
 * diagnóstico de rede não — é uma medição do agora, como toda saúde de
 * conexão nesta spec (§12). A chave do STUN de terceiro, a ajuda nas chamadas e
 * o indicador de configuração não padrão também não persistem aqui: quem decide
 * o valor efetivo é o núcleo, e `query.preferences` é a fonte deles.
 */

/** §10, 3.1 — "Tudo" / "Só menções" / "Nada" por comunidade. */
export type NotificationLevel = "all" | "mentions" | "none";

export const NOTIFICATION_LABEL: Record<NotificationLevel, string> = {
  all: "Tudo",
  mentions: "Só menções",
  none: "Nada",
};

/*
 * As listas de dispositivos simulados saíram daqui (§75). Enquanto nada capturava, inventar
 * "Blue Yeti" era a escolha certa — pedir permissão de microfone por uma tela falsa cobra um
 * custo real. Deixou de ser quando a §68 ligou `settings.setDevice` ao núcleo: a partir dali
 * o que se persistia era um id inexistente. Quem enumera de verdade é `live/dispositivos.ts`.
 */

/**
 * §10, 3.1 — os três nomes que `diag.run` devolve (`backend-v2.md` §15.4, §24.3).
 * Até 2026-12-01 a tela conhecia dois e os sorteava: o tipo nascia "moderado" e os
 * peers, um número aleatório entre 8 e 19 a cada clique, sem pergunta nenhuma ao núcleo.
 */
export type NatType = "open" | "moderate" | "cgnat";

function natDe(v: string): NatType {
  // O núcleo já devolve o pior caso quando a sonda falha (§15.4); um nome fora dos três
  // recebe o mesmo tratamento, em vez de virar uma tela otimista.
  return v === "open" || v === "moderate" ? v : "cgnat";
}

/**
 * `backend-v2.md` §17.2 (emenda de 2026-12-01, B29) — a chave do STUN de terceiro como o
 * núcleo a resolve. `servers` é a lista configurada, mesmo desligada.
 */
export interface StunDeTerceiro {
  enabled: boolean;
  servers: string[];
  source: "default" | "user" | "env";
}

/** §25.6/U-22 e §24.5/L-18 — as ações com assinatura falsa que chegaram de uma comunidade. */
export interface IntegridadeDaComunidade {
  communityId: string;
  badSignature: number;
}

/**
 * §27.2 `config.invalid` — um valor de configuração que veio fora da faixa (ajustado ao
 * limite) ou ilegível (trocado pelo default), e de onde ele veio.
 */
export interface ConfigInvalida {
  key: string;
  given: string;
  used: string;
  source: "env" | "file";
}

/** O bloco `network` de `query.preferences` — o que a aba Rede desenha. */
export interface RedeDoNucleo {
  thirdPartyStun: StunDeTerceiro;
  nonDefault: string[];
  callHelp: AjudaNasChamadas;
  integrity?: IntegridadeDaComunidade[];
  invalidConfig?: ConfigInvalida[];
}

/** O que `diag.run` devolve e esta tela usa. */
export interface ResultadoDoDiagnostico {
  natType: string;
  peerCount: number;
  stunReachable?: boolean;
}

/**
 * Porta de escrita das preferências no núcleo (§15.4, sem fila) —
 * injetada pelo sincronizador, porque esta store não conhece IPC-R. A escrita
 * local é síncrona e imediata (o LS é dela); o núcleo persiste a MESMA decisão
 * para sobreviver ao reload — dono duplicado do ESTADO não há: quem manda é a
 * última escrita, e `query.preferences` hidrata só no boot.
 */
export interface PortaDeEscritaPreferencias {
  setDevice(kind: "microphone" | "camera" | "output", deviceId: string): Promise<unknown>;
  setVolume(kind: "input" | "output", value: number): Promise<unknown>;
  setParticipantVolume(communityId: string, identityKey: string, volume: number): Promise<unknown>;
  setNotifications(arg: { enabled?: boolean; communityId?: string; level?: string }): Promise<unknown>;
  /** §15.4 `settings.setThirdPartyStun` (emenda de 2026-12-01). */
  setThirdPartyStun(enabled: boolean): Promise<unknown>;
  /** §17.7 — quando este computador leva a chamada entre duas outras pessoas. */
  setCallHelp(mode: AjudaNasChamadas): Promise<unknown>;
  /** §15.4 `diag.run` — leitura, não escrita; mora aqui porque é a mesma tela e o mesmo núcleo. */
  diagnosticar(): Promise<ResultadoDoDiagnostico>;
  /**
   * `query.preferences` → `network`, relido ao abrir a aba Rede. As contagens de integridade
   * mudam com o processo vivo, e a leitura do boot envelheceria.
   */
  lerRede(): Promise<RedeDoNucleo>;
}

let portaDeEscrita: PortaDeEscritaPreferencias | null = null;

/**
 * §15.4 "Preferências locais" — a escolha vale na hora aqui, e o núcleo a guarda. A escrita que ele não
 * confirmou é repetida no próximo resync, antes da leitura: sem isso a tela diria microfone B, o núcleo
 * guardaria A, e a abertura seguinte devolveria A sem avisar ninguém.
 *
 * Por escolha, só a última: a falha de uma anterior não pode voltar por cima da que veio depois dela.
 */
const espelhos = new Map<string, { readonly envio: () => Promise<unknown>; falhou: boolean }>();

function espelhar(chave: string, envio: () => Promise<unknown>): void {
  espelhos.set(chave, { envio, falhou: false });
  void mandar(chave);
}

async function mandar(chave: string): Promise<void> {
  const este = espelhos.get(chave)!;
  try {
    await este.envio();
    if (espelhos.get(chave) === este) espelhos.delete(chave);
  } catch {
    este.falhou = true;
  }
}

/**
 * Repete o que não confirmou. Chamado pelo resync (§15.2 4d) antes de `query.preferences`: na ordem
 * inversa, a leitura traria o valor velho por cima do que a pessoa escolheu.
 */
export async function reenviarPreferencias(): Promise<void> {
  if (portaDeEscrita === null) return;
  for (const [chave, { falhou }] of [...espelhos]) if (falhou) await mandar(chave);
}

function porComunidade(
  volumes: ReadonlyArray<{ communityId: string; identityKey: string; volume: number }>,
): Record<string, Record<string, number>> {
  const r: Record<string, Record<string, number>> = {};
  for (const v of volumes) (r[v.communityId] ??= {})[v.identityKey.toLowerCase()] = v.volume;
  return r;
}

/** De 0 a 100, o volume desta pessoa neste computador. */
export function volumeDaPessoa(
  { volumePorPessoa }: Pick<SettingsState, "volumePorPessoa">,
  communityId: string | null,
  identityId: string,
): number {
  return (communityId === null ? undefined : volumePorPessoa[communityId]?.[identityId.toLowerCase()]) ?? 100;
}

interface SettingsState {
  microphoneId: string;
  cameraId: string;
  outputId: string;
  /** 0-100, §6 (Slider). */
  inputVolume: number;
  outputVolume: number;
  /** §8, 1.4 — o volume que cada pessoa tem aqui, por comunidade. Quem não está na lista está em 100. */
  volumePorPessoa: Record<string, Record<string, number>>;
  /** Só nesta conta e neste computador. Cada tela tem um nível separado da voz. */
  volumePorTela: Record<string, number>;
  redeDeVideo: PreferenciasDeVideo;
  ajustarRedeDeVideo: (patch: Partial<PreferenciasDeVideo>) => void;
  /**
   * Ajustes de áudio (Fatia do karaokê, Épico 4) — são preferência LOCAL de captura e
   * nunca atravessam o fio: aplicam-se nas constraints do `getUserMedia` e no loop de VAD.
   * `processamentoVoz` liga EC/NS/AGC do navegador; para música ligada, quem canta
   * costuma desligar para o AGC não "apagar" a voz no meio do playback.
   */
  processamentoVoz: boolean;
  /** 0-100 — quanto MAIOR, mais sensível (threshold de VAD mais baixo). */
  sensibilidadeVoz: number;
  /** Push-to-talk: ligado, o microfone só abre com a tecla pressionada. */
  pttAtivo: boolean;
  fecharNaBandeja: boolean;
  setFecharNaBandeja: (ativo: boolean) => void;
  /** `KeyboardEvent.key` da tecla do push-to-talk. */
  pttTecla: string;
  notificationsEnabled: boolean;
  notificationByCommunity: Record<string, NotificationLevel>;
  /**
   * B63(b) — o mudo por conversa direta, espelhando o mudo de canal
   * (`local_channel_pref.muted`). Só ids de conversa → `true`; ausência é "com som".
   * Preferência **local deste aparelho** (não replica, não avisa ninguém), persistida
   * com o resto desta store — o núcleo não tem superfície de mudo para DM, e o badge
   * (`DmRailButton`) é quem a consulta. Esquecer a conversa limpa a entrada.
   */
  dmMutedByConversation: Record<string, true>;
  /**
   * U-33 (emenda de 2026-09-13) — o nome que eu dei a cada contato de conversa direta.
   * Mesma natureza do mudo acima: local deste aparelho, não replica e não avisa o par.
   * A chave é o `conversationId`, e não a chave do par, porque ele já inclui a minha
   * identidade (§31.2): uma identidade nova nesta máquina não herda os nomes da anterior.
   */
  dmNomeDoContato: Record<string, string>;
  dmAgenda: Agenda;
  /**
   * A cor de destaque da conta (aba Aparência, emenda de 2026-12-08), `#rrggbb`; `null` é o
   * accent de `tokens.css`. Local: não viaja e não replica. É da conta, não da máquina — cada
   * conta deste computador pode ter a sua —, e quem a aplica é `lib/tema.ts`.
   */
  corDeDestaque: string | null;
  /**
   * U-01 — o último backup que esta conta salvou por aqui, e as comunidades que ele levou: o
   * arquivo guarda as do momento, e as seguintes ficam de fora até o próximo. `null` é "não
   * sei" (backup de antes desta versão, ou de outro computador), nunca "não existe".
   */
  ultimoBackup: { em: number; comunidades: string[] } | null;

  /** `null` = ainda não medido nesta sessão — a tela não mostra número que não mediu. */
  natType: NatType | null;
  diagnosticRunning: boolean;
  /** A última medição não voltou. O resultado anterior, se houver, continua na tela. */
  diagnosticFailed: boolean;
  connectedPeers: number | null;
  /** Se o servidor de endereço respondeu à sonda; `null` = não medido. */
  stunReachable: boolean | null;
  /** `null` = o núcleo ainda não respondeu `query.preferences`. */
  stunDeTerceiro: StunDeTerceiro | null;
  /** §17.7; `null` como acima. */
  ajudaNasChamadas: AjudaNasChamadas | null;
  /** U-21 — chaves de rede fora do default por ambiente ou flag (`backend-v2.md` §25.5). */
  redeForaDoPadrao: string[];
  /** U-22 e L-18 — só as comunidades com algo a mostrar. */
  integridade: IntegridadeDaComunidade[];
  /** §27.2 — os valores de configuração que o núcleo ajustou no boot. */
  configInvalida: ConfigInvalida[];

  configurarEscrita: (porta: PortaDeEscritaPreferencias | null) => void;
  /** `query.preferences` → espelho. Só no boot; depois, a palavra é da tela. */
  aplicarRemoto: (prefs: {
    device?: { microphoneId?: string; cameraId?: string; outputId?: string; inputVolume?: number; outputVolume?: number };
    participantVolumes?: Array<{ communityId: string; identityKey: string; volume: number }>;
    notifications?: { enabled: boolean; byCommunity: Array<{ communityId: string; level: string }> };
    network?: RedeDoNucleo;
  }) => void;

  setDevice: (kind: "microphone" | "camera" | "output", id: string) => void;
  setVolume: (kind: "input" | "output", value: number) => void;
  setVolumeDaPessoa: (communityId: string, identityId: string, volume: number) => void;
  setVolumeDaTela: (chave: string, volume: number) => void;
  setProcessamentoVoz: (v: boolean) => void;
  setSensibilidadeVoz: (v: number) => void;
  setPttAtivo: (v: boolean) => void;
  setPttTecla: (tecla: string) => void;
  setNotificationsEnabled: (enabled: boolean) => void;
  setCommunityNotification: (
    communityId: string,
    level: NotificationLevel,
  ) => void;
  /** B63(b) — silencia (`true`) ou reativa (apaga a entrada) uma conversa direta. */
  setDmMuted: (conversationId: string, muted: boolean) => void;
  /** U-33 — dá (`string`) ou tira (`null`) o nome local de um contato. */
  setDmNomeDoContato: (conversationId: string, nome: string | null) => void;
  /** `#rrggbb` (qualquer forma que `normalizarHex` aceite) ou `null` para voltar ao padrão. */
  setCorDeDestaque: (hex: string | null) => void;
  registrarBackup: (comunidades: string[]) => void;
  /** §17.2 (emenda de 2026-12-01) — liga/desliga o STUN de terceiro. Travada quando a origem é o ambiente. */
  setStunDeTerceiro: (enabled: boolean) => void;
  setAjudaNasChamadas: (mode: AjudaNasChamadas) => void;
  runDiagnostic: () => Promise<void>;
  /** Relê `network` do núcleo — a aba Rede chama ao abrir. */
  recarregarRede: () => Promise<void>;
}

/** U-35 — os campos desta store que são da máquina, e não da conta. */
export const PREFERENCIAS_DA_MAQUINA = [
  "microphoneId",
  "cameraId",
  "outputId",
  "inputVolume",
  "outputVolume",
  "processamentoVoz",
  "sensibilidadeVoz",
  "pttAtivo",
  "pttTecla",
  "fecharNaBandeja",
] as const;

/**
 * O que sobrevive ao reload. Fora: o diagnóstico, que é medição do agora (§12), e o que é do
 * núcleo — a chave do STUN de terceiro, a ajuda nas chamadas, o indicador de rede e a
 * integridade: guardá-los aqui mostraria, no boot seguinte, um valor que pode não valer mais.
 */
export function persistido({
  diagnosticRunning: _running,
  diagnosticFailed: _falhou,
  connectedPeers: _peers,
  stunReachable: _alcancavel,
  natType: _nat,
  stunDeTerceiro: _stun,
  ajudaNasChamadas: _ajuda,
  redeForaDoPadrao: _fora,
  integridade: _integridade,
  configInvalida: _configInvalida,
  ...rest
}: SettingsState) {
  return rest;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      microphoneId: "default",
      processamentoVoz: true,
      sensibilidadeVoz: 55,
      pttAtivo: false,
      fecharNaBandeja: false,
      setFecharNaBandeja: (ativo) => set({ fecharNaBandeja: ativo }),
      pttTecla: "F2",
      cameraId: "default",
      outputId: "default",
      inputVolume: 80,
      outputVolume: 100,
      volumePorPessoa: {},
      volumePorTela: {},
      redeDeVideo: preferenciasDeVideo(),
      ajustarRedeDeVideo: (patch) => set(s => ({ redeDeVideo: preferenciasDeVideo({ ...s.redeDeVideo, ...patch }) })),
      notificationsEnabled: true,
      notificationByCommunity: {},
      dmMutedByConversation: {},
      dmNomeDoContato: {},
      dmAgenda: { categorias: [], itens: {} },
      corDeDestaque: null,
      ultimoBackup: null,

      natType: null,
      diagnosticRunning: false,
      diagnosticFailed: false,
      connectedPeers: null,
      stunReachable: null,
      stunDeTerceiro: null,
      ajudaNasChamadas: null,
      redeForaDoPadrao: [],
      integridade: [],
      configInvalida: [],

      configurarEscrita: (porta) => {
        portaDeEscrita = porta;
      },

      aplicarRemoto: (prefs) =>
        set(() => ({
          ...(prefs.device?.microphoneId !== undefined ? { microphoneId: prefs.device.microphoneId } : {}),
          ...(prefs.device?.cameraId !== undefined ? { cameraId: prefs.device.cameraId } : {}),
          ...(prefs.device?.outputId !== undefined ? { outputId: prefs.device.outputId } : {}),
          ...(prefs.device?.inputVolume !== undefined ? { inputVolume: prefs.device.inputVolume } : {}),
          ...(prefs.device?.outputVolume !== undefined ? { outputVolume: prefs.device.outputVolume } : {}),
          ...(prefs.participantVolumes !== undefined ? { volumePorPessoa: porComunidade(prefs.participantVolumes) } : {}),
          ...(prefs.notifications !== undefined ? { notificationsEnabled: prefs.notifications.enabled } : {}),
          ...(prefs.notifications !== undefined
            ? {
                notificationByCommunity: Object.fromEntries(
                  prefs.notifications.byCommunity.map((n) => [n.communityId, n.level as NotificationLevel]),
                ),
              }
            : {}),
          ...(prefs.network !== undefined
            ? {
                stunDeTerceiro: { ...prefs.network.thirdPartyStun, servers: [...prefs.network.thirdPartyStun.servers] },
                ajudaNasChamadas: prefs.network.callHelp,
                redeForaDoPadrao: [...prefs.network.nonDefault],
                integridade: (prefs.network.integrity ?? []).map((i) => ({ ...i })),
                configInvalida: (prefs.network.invalidConfig ?? []).map((i) => ({ ...i })),
              }
            : {}),
        })),

      setDevice: (kind, id) => {
        set(
          kind === "microphone"
            ? { microphoneId: id }
            : kind === "camera"
              ? { cameraId: id }
              : { outputId: id },
        );
        espelhar(`device:${kind}`, () => portaDeEscrita?.setDevice(kind, id) ?? Promise.reject(new Error("sem núcleo")));
      },

      setVolume: (kind, value) => {
        set(kind === "input" ? { inputVolume: value } : { outputVolume: value });
        espelhar(`volume:${kind}`, () => portaDeEscrita?.setVolume(kind, value) ?? Promise.reject(new Error("sem núcleo")));
      },

      setVolumeDaPessoa: (communityId, identityId, volume) => {
        const quem = identityId.toLowerCase();
        set((s) => ({
          volumePorPessoa: { ...s.volumePorPessoa, [communityId]: { ...s.volumePorPessoa[communityId], [quem]: volume } },
        }));
        espelhar(`volume:${communityId}:${quem}`, () =>
          portaDeEscrita?.setParticipantVolume(communityId, quem, volume) ?? Promise.reject(new Error("sem núcleo")),
        );
      },

      setVolumeDaTela: (chave, volume) =>
        set((s) => ({ volumePorTela: { ...s.volumePorTela, [chave]: limitarVolume(volume) } })),

      setProcessamentoVoz: (v) => set({ processamentoVoz: v }),
      setSensibilidadeVoz: (v) => set({ sensibilidadeVoz: Math.max(0, Math.min(100, v)) }),
      setPttAtivo: (v) => set({ pttAtivo: v }),
      setPttTecla: (tecla) => set({ pttTecla: tecla }),

      setNotificationsEnabled: (notificationsEnabled) => {
        set({ notificationsEnabled });
        espelhar("notif:global", () =>
          portaDeEscrita?.setNotifications({ enabled: notificationsEnabled }) ?? Promise.reject(new Error("sem núcleo")),
        );
      },

      setCommunityNotification: (communityId, level) => {
        set((state) => ({
          notificationByCommunity: {
            ...state.notificationByCommunity,
            [communityId]: level,
          },
        }));
        espelhar(`notif:${communityId}`, () =>
          portaDeEscrita?.setNotifications({ communityId, level }) ?? Promise.reject(new Error("sem núcleo")),
        );
      },

      setDmMuted: (conversationId, muted) => {
        // Sem porta e sem fio: o núcleo não conhece mudo de DM, e é assim por desenho —
        // como o mudo de canal, é preferência de quem lê. `false` apaga em vez de marcar,
        // para o mapa não crescer com o histórico de conversas esquecidas.
        set((state) => {
          if (!muted) {
            if (state.dmMutedByConversation[conversationId] === undefined) return state;
            const { [conversationId]: _fora, ...resto } = state.dmMutedByConversation;
            return { dmMutedByConversation: resto };
          }
          return {
            dmMutedByConversation: { ...state.dmMutedByConversation, [conversationId]: true },
          };
        });
      },

      setDmNomeDoContato: (conversationId, nome) => {
        // Sem porta, pela mesma razão do mudo: o núcleo não conhece o nome que eu dou ao
        // par, e mandá-lo para lá o transformaria em algo que um dia poderia viajar.
        set((state) => {
          if (nome === null) {
            if (state.dmNomeDoContato[conversationId] === undefined) return state;
            const { [conversationId]: _fora, ...resto } = state.dmNomeDoContato;
            return { dmNomeDoContato: resto };
          }
          return { dmNomeDoContato: { ...state.dmNomeDoContato, [conversationId]: nome } };
        });
      },

      setCorDeDestaque: (hex) => {
        // Sem porta: preferência de quem olha, como o mudo e o nome de contato. Valor que não
        // é cor não entra — persistido, ele viraria um tema quebrado em todo boot.
        const cor = hex === null ? null : normalizarHex(hex);
        if (hex !== null && cor === null) return;
        set({ corDeDestaque: cor });
      },

      registrarBackup: (comunidades) => set({ ultimoBackup: { em: Date.now(), comunidades } }),

      setStunDeTerceiro: (enabled) => {
        const atual = get().stunDeTerceiro;
        // O ambiente vence a chave (§17.2): escrever aqui mudaria a tela e não a rede.
        if (atual === null || atual.source === "env") return;
        set({ stunDeTerceiro: { ...atual, enabled, source: "user" } });
        espelhar("rede:stunDeTerceiro", () =>
          portaDeEscrita?.setThirdPartyStun(enabled) ?? Promise.reject(new Error("sem núcleo")),
        );
      },

      setAjudaNasChamadas: (ajudaNasChamadas) => {
        set({ ajudaNasChamadas });
        espelhar("rede:ajudaNasChamadas", () =>
          portaDeEscrita?.setCallHelp(ajudaNasChamadas) ?? Promise.reject(new Error("sem núcleo")),
        );
      },

      recarregarRede: async () => {
        if (portaDeEscrita === null) return;
        try {
          const network = await portaDeEscrita.lerRede();
          get().aplicarRemoto({ network });
        } catch {
          // Sem resposta, fica o que a leitura anterior trouxe.
        }
      },

      runDiagnostic: async () => {
        if (portaDeEscrita === null) {
          set({ diagnosticFailed: true });
          return;
        }
        set({ diagnosticRunning: true });
        try {
          // A contagem de peers muda a cada medição: é o que ela é, um número do momento,
          // não um dado estável da comunidade.
          const r = await portaDeEscrita.diagnosticar();
          set({
            natType: natDe(r.natType),
            connectedPeers: r.peerCount,
            stunReachable: r.stunReachable ?? null,
            diagnosticFailed: false,
          });
        } catch {
          // Sem resposta do núcleo não há medida: fica a anterior, ou nenhuma, e a tela diz.
          set({ diagnosticFailed: true });
        } finally {
          set({ diagnosticRunning: false });
        }
      },
    }),
    {
      name: "comunidade-p2p:settings",
      version: 1,
      partialize: persistido,
      merge: (salvo, padrao) => {
        const dados = salvo as Partial<SettingsState> | undefined;
        return { ...padrao, ...dados, redeDeVideo: preferenciasDeVideo(dados?.redeDeVideo) };
      },
      // §3.6/U-35 — dispositivos, volumes, processamento de voz e push-to-talk são da MÁQUINA
      // e atravessam a troca; notificações, silêncio e nome local de contato são da conta. O
      // `conversationId` de uma DM é o mesmo nas duas pontas: duas contas deste computador
      // que conversassem entre si escreveriam na mesma chave se o nome fosse da máquina.
      storage: armazenamentoPorConta<ReturnType<typeof persistido>>({ globais: PREFERENCIAS_DA_MAQUINA }),
    },
  ),
);
