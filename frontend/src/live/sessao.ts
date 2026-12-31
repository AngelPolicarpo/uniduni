/**
 * Sessão — o estado do canal com o núcleo e a porta de entrada do produto (§3.3, §15.2).
 *
 * Esta store é a única que sabe conectar. Todas as outras se registram em `registrarResync`
 * e são chamadas quando o cliente pede resync — por bump de epoch (§15.2 4d) ou por
 * assinatura stale (§15.1 r. 5). É o que cumpre "refazer todas as queries ativas" sem que
 * cada store tenha que ouvir o transporte.
 *
 * O gate de primeiro uso é `core.status.phase`, não `query.identity`: `query.identity` é
 * `standard` e, sem identidade, recusa com `E_NO_IDENTITY` — perguntar por ela para
 * descobrir que não existe seria usar um erro como resposta.
 */

import { create } from "zustand";
import { api, cliente } from "../ipc/api";
import { conectar, pontePresente } from "../ipc/bridge";
import { codigoDoErro } from "../ipc/frames";
import { useCommunityStore } from "../store/communityStore";
import { useIdentityStore } from "../store/identityStore";
import { identidade as adaptarIdentidade } from "./adaptadores";
import type { MotivoDeResync } from "../ipc/client";
import type { CoreStatus, EstadoDoEspaco, IdentityDto, Presence } from "../ipc/dto";

export type EstadoDaSessao =
  | "inicial"
  | "conectando"
  | "sem-shell"
  | "sem-identidade"
  | "pronto"
  | "reconectando"
  | "falhou";

interface Sessao {
  estado: EstadoDaSessao;
  motivo: string | null;
  status: CoreStatus | null;
  identidade: IdentityDto | null;
  epoch: number;

  iniciar(): Promise<void>;
  recarregar(origem?: MotivoResync): Promise<void>;
  /** "Tentar de novo" da tela de falha — o mesmo caminho do resync, a pedido de quem olha. */
  reconectar(): Promise<void>;
  criarIdentidade(arg: { displayName: string; avatarColor: number }): Promise<void>;
  aceitarCofreInseguro(): Promise<void>;
  /**
   * B65 — o "Tentar agora" da faixa de disco cheio. O núcleo confere o volume já; com a
   * folga de volta, ele mesmo reinicia (§15.2), e a tela segue pelo ciclo de sempre.
   */
  conferirEspaco(): Promise<void>;
  /** §5.5 — devolve quantas comunidades o backup trouxe, para a tela dizer o que voltou. */
  importarIdentidade(passphrase: string): Promise<{ communities: number }>;
  definirPresenca(presence: Presence): Promise<void>;
  /** §15.4 — `community.create`. */
  criarComunidade(arg: {
    privateRoom?: boolean;
    name: string;
    iconEmoji?: string;
    iconColor: number;
    description?: string;
    /** WebP em base64 (§6.4.2). */
    iconImage?: string;
  }): Promise<{ communityId: string; defaultChannelId: string }>;
  /** §12.4 — `invite.redeem`. Sem canal padrão, ainda falta alguém de lá responder. */
  entrarComunidade(arg: { codeOrLink: string }): Promise<{ communityId: string; defaultChannelId: string | null }>;
}

/**
 * Por que o resync foi pedido — o consumidor decide o quanto refazer.
 *
 * `epoch` é o reinício do núcleo (§15.2 4d): queries E a chamada de voz (B43).
 * `stale` é uma assinatura que perdeu eventos (§15.1 r.5): só queries, nunca voz —
 * refazer a chamada a cada janela estourada derrubaria quem está nela sem motivo.
 * `recarregar` é o resto (boot, comunidade nova, `core.ready`): só queries.
 */
export type MotivoResync = MotivoDeResync | { readonly tipo: "recarregar" };

/** Assinantes de resync. Set, não array: registrar duas vezes não deve refazer duas vezes. */
const resyncs = new Set<(motivo: MotivoResync) => void>();

export function registrarResync(fn: (motivo: MotivoResync) => void): () => void {
  resyncs.add(fn);
  return () => resyncs.delete(fn);
}

function dispararResync(motivo: MotivoResync): void {
  for (const fn of resyncs) fn(motivo);
}

/** Passado isto, segue sem ela: a comunidade existe, e o rail a mostra quando a releitura vier. */
const PRAZO_DO_RAIL_MS = 5_000;

/**
 * Espera a comunidade recém-criada, ou em que se acabou de entrar, chegar ao rail. O
 * `recarregar()` só dispara a releitura da lista. Quem abria a comunidade logo depois dele
 * abria uma que ainda não estava no espelho, e o shell voltava para a primeira do rail: criar
 * ou entrar terminava na comunidade em que já se estava.
 */
function chegarAoRail(communityId: string): Promise<void> {
  const chegou = () => useCommunityStore.getState().joinedCommunityIds.includes(communityId);
  // Sem ninguém registrado para reler a lista, não há o que esperar.
  if (resyncs.size === 0 || chegou()) return Promise.resolve();
  return new Promise((seguir) => {
    const fim = () => {
      clearTimeout(prazo);
      parar();
      seguir();
    };
    const prazo = setTimeout(fim, PRAZO_DO_RAIL_MS);
    const parar = useCommunityStore.subscribe(() => {
      if (chegou()) fim();
    });
  });
}

let ligado = false;

/**
 * §15.2 — o prazo que separa "reconectando" de "falhou". O respawn de §3.3 tem backoff de
 * 1 s/4 s/10 s e até três tentativas em 60 s; passado o teto, o núcleo não volta mais e a
 * tela precisa dizer isso com um botão, em vez de girar para sempre.
 */
const PRAZO_DE_RECONEXAO_MS = 60_000;
let prazoDeReconexao: ReturnType<typeof setTimeout> | null = null;

function armarPrazoDeReconexao(): void {
  desarmarPrazoDeReconexao();
  prazoDeReconexao = setTimeout(() => {
    prazoDeReconexao = null;
    const { estado } = useSessao.getState();
    if (estado !== "conectando" && estado !== "reconectando") return;
    useSessao.setState({
      estado: "falhou",
      motivo: "A parte do Uniduni que guarda os dados reiniciou e não voltou a responder.",
    });
  }, PRAZO_DE_RECONEXAO_MS);
}

function desarmarPrazoDeReconexao(): void {
  if (prazoDeReconexao === null) return;
  clearTimeout(prazoDeReconexao);
  prazoDeReconexao = null;
}

/**
 * Sem núcleo agora. Antes da primeira leitura não se sabe nem se a conta tem identidade: a tela continua
 * abrindo, ou mostraria "Crie sua identidade" a quem já tem uma. Depois dela, fica de pé, reconectando.
 */
function semNucleo(s: Pick<Sessao, "status">): EstadoDaSessao {
  return s.status === null ? "conectando" : "reconectando";
}

export const useSessao = create<Sessao>((set, get) => ({
  estado: "inicial",
  motivo: null,
  status: null,
  identidade: null,
  epoch: 0,

  async iniciar() {
    if (ligado) return;
    ligado = true;
    if (!pontePresente()) {
      set({
        estado: "sem-shell",
        motivo:
          "O Uniduni precisa do aplicativo para acessar seus dados locais. Em desenvolvimento, execute npm run dev na pasta app/ para abrir a janela do Electron.",
      });
      return;
    }
    set({ estado: "conectando", motivo: null });
    // §15.2 4e — o `conn-reconnecting` começa no instante em que o núcleo cai, não quando o
    // substituto responde: entre o `exit` e o `hello` do respawn passam até 10 s de backoff,
    // e é a porta velha que o cliente larga aqui. Consultar nesse intervalo dava `E_NO_PORT`
    // e prendia a sessão em "falhou" para sempre — o resync de epoch (4d) sai só no
    // `onResync`, quando existe núcleo novo do outro lado.
    cliente.onDesconectado((epoch) => {
      set((s) => ({ estado: semNucleo(s), epoch, motivo: null }));
      armarPrazoDeReconexao();
    });
    let esperandoOPrimeiro = true;
    cliente.onResync((motivo) => {
      // O resync (queries E a reentrada de voz de B43) sai pelo `recarregar` abaixo, DEPOIS
      // do núcleo responder — refazer `voice.join` contra um núcleo que ainda está subindo
      // falharia à toa e piscaria `failed` no meio da reconexão.
      if (motivo.tipo === "epoch") {
        desarmarPrazoDeReconexao();
        // Na troca de conta o primeiro `hello` já é de um núcleo que reiniciou, e quem espera
        // por ele, logo abaixo, é que lê tudo.
        if (esperandoOPrimeiro) return;
        set((s) => ({ estado: semNucleo(s), epoch: motivo.epoch, motivo: null }));
        void get().recarregar(motivo);
        return;
      }
      dispararResync(motivo);
    });
    try {
      const conexao = await conectar(cliente).finally(() => {
        esperandoOPrimeiro = false;
      });
      set({ epoch: conexao.epoch });
      await get().recarregar();
    } catch (e) {
      set({ estado: "falhou", motivo: e instanceof Error ? e.message : "falha ao conectar" });
    }
  },

  async recarregar(origem: MotivoResync = { tipo: "recarregar" }) {
    try {
      const status = await api.coreStatus();
      if (status.phase === "awaiting-identity") {
        set({ estado: "sem-identidade", status, identidade: null, epoch: status.epoch });
        useIdentityStore.getState().aplicarRemoto(null);
        return;
      }
      const identidade = await api.identity().catch((e) => {
        // Fase adiantada e identidade ainda não carregada não é falha de sessão: a tela de
        // primeiro uso cobre o caso e o `core.ready` reconsulta.
        if (codigoDoErro(e) === "E_NO_IDENTITY") return null;
        throw e;
      });
      // O espelho entra ANTES do "pronto": é por ele que a rota `/` escolhe entre o primeiro
      // uso e o shell. Vindo só com a consulta do resync, um instante depois, quem já tinha
      // conta via "Crie sua identidade" piscar em toda abertura.
      useIdentityStore.getState().aplicarRemoto(identidade === null ? null : adaptarIdentidade(identidade));
      set({
        estado: identidade === null ? "sem-identidade" : "pronto",
        status,
        identidade,
        epoch: status.epoch,
        motivo: null,
      });
      dispararResync(origem);
    } catch (e) {
      // O núcleo caiu antes ou no meio da leitura (§15.2 passo 2): isso é a reconexão em curso,
      // não fim de linha. O `hello` do próximo lê tudo de novo, e quem decide que ele não vem é
      // o prazo armado no `onDesconectado` — declarar falha aqui apagava a tela por causa do backoff.
      if (!cliente.conectado || codigoDoErro(e) === "E_CORE_RESTARTED") return;
      set({ estado: "falhou", motivo: e instanceof Error ? e.message : "falha ao ler o núcleo" });
    }
  },

  /**
   * "Tentar de novo" da tela de falha. Refaz o aperto de mão quando não há porta — é o
   * caso do boot que estourou o prazo — e daí em diante é o mesmo `recarregar` do resync.
   */
  async reconectar() {
    set((s) => ({ estado: semNucleo(s), motivo: null }));
    if (!cliente.conectado) {
      try {
        const conexao = await conectar(cliente);
        set({ epoch: conexao.epoch });
      } catch (e) {
        set({ estado: "falhou", motivo: e instanceof Error ? e.message : "falha ao conectar" });
        return;
      }
    }
    await get().recarregar();
  },

  async criarIdentidade(arg) {
    await api.identityCreate(arg);
    // `identity.create` é o que tira o núcleo de `awaiting-identity`; o `core.ready` chega
    // por evento, mas a tela não precisa esperar o evento para sair do formulário.
    await get().recarregar();
  },

  /**
   * §3.2 L-2 — o aceite explícito. Depois dele, `core.status` continua dizendo
   * `insecure-fallback`: o aceite não torna o cofre seguro, e o indicador permanente que a
   * limitação declarada exige segue aceso no shell.
   */
  async aceitarCofreInseguro() {
    await api.identityAcceptInsecureKeystore();
  },

  async conferirEspaco() {
    const r = await api.coreStorageCheck();
    aplicarEspaco(r.state);
  },

  async importarIdentidade(passphrase) {
    const r = await api.identityImport({ passphrase });
    await get().recarregar();
    return { communities: r.communities };
  },

  async definirPresenca(presence) {
    await api.identitySetPresence(presence);
    set((s) => (s.identidade === null ? s : { identidade: { ...s.identidade, presence } }));
  },

  /**
   * §15.4 `community.create` — a resposta traz `{communityId, defaultChannelId}`.
   * O `recarregar()` dispara o resync: o rail e a estrutura da comunidade nova
   * vêm das queries, não de estado local montado à mão.
   */
  async criarComunidade(arg) {
    const r = await api.communityCreate(arg);
    await get().recarregar();
    await chegarAoRail(r.communityId);
    return r;
  },

  /**
   * §12.4 `invite.redeem` — o `recarregar()` dispara o resync e o rail passa a incluí-la, como
   * em `criarComunidade`; também quando ela ainda está "entrando".
   */
  async entrarComunidade(arg) {
    const { communityId, defaultChannelId } = await api.inviteRedeem(arg);
    await get().recarregar();
    await chegarAoRail(communityId);
    return { communityId, defaultChannelId };
  },
}));

/**
 * Assinaturas do ciclo do núcleo. Ficam fora do `create` porque só podem sair depois da
 * porta existir — assinar antes enfileiraria `sub` num cliente sem porta.
 */
export function assinarCicloDoNucleo(): void {
  // `core.ready` é assinado pelo sincronizador (§15.5) — assiná-lo aqui também faria toda
  // partida de núcleo recarregar a sessão duas vezes.
  cliente.subscribe("core.restarted", (data) => {
    const epoch = (data as { epoch?: number })?.epoch;
    if (typeof epoch === "number") cliente.handleCoreEpoch(epoch);
  });
  // §15.5 (emenda de 2026-12-01, B65) — por transição; o estado de quem chega depois vem
  // em `core.status`, que o `recarregar` já lê.
  cliente.subscribe("core.storage", (data) => {
    const state = (data as { state?: unknown })?.state;
    if (state === "ok" || state === "full" || state === "recovering") aplicarEspaco(state);
  });
}

function aplicarEspaco(storage: EstadoDoEspaco): void {
  const atual = useSessao.getState().status;
  if (atual === null || atual.storage === storage) return;
  useSessao.setState({ status: { ...atual, storage } });
}
