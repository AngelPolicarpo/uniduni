import { api, cliente } from "../ipc/api";
import { ateResponder } from "./ateResponder";
import { comExclusao, emConsulta } from "./consultas";
import { desligar } from "./dmVoz";
import { motivoDaRecusa } from "./recusas";
import { TEXTO_CONVERSA_DESATUALIZADA, compararMensagens } from "../features/dm/dmRegras";
import { useDmCallStore } from "../store/dmCallStore";
import { useDmStore } from "../store/dmStore";
import { removerDaAgenda } from "../features/dm/agenda";
import { useSettingsStore } from "../store/settingsStore";
import { useToastStore } from "../store/toastStore";
import { notificarConversa } from "./sons";
import type {
  DmMessageDto,
  DmMessagesPage,
  EvDmDelivered,
  EvDmLate,
  EvDmMessageUpdated,
  EvDmReordered,
  StagedAttachmentDto,
} from "../ipc/dto";
import type { MotivoResync } from "./sessao";

/**
 * A ponte entre a superfície IPC-R de §31.16 e a store de DM — U-33 / B60.
 *
 * O contrato desta camada é o de §15.1 regra 5: **evento é sinal para reconsultar**. A conversa que está na tela é relida
 * na hora; a que só está guardada, quando a pessoa volta a ela. A entrega (`dm.delivered`) é a exceção: o que ela traz é
 * um número que só cresce, e aplicá-lo diz o mesmo que perguntar.
 */

/** §31.16.1 — quantas mensagens a página traz. O núcleo tem o teto real de §31.18. */
const PAGINA = 50;
/** Quantas páginas se releem de uma vez. Além disto a conversa recomeça do fim. */
const PAGINAS_RELIDAS = 40;

/** §31.16.1 `dm.typing` — TTL de 5 s, e é o renderer quem o aplica. */
const TYPING_TTL_MS = 5_000;

const temporizadoresDeDigitacao = new Map<string, number>();
let versaoDaLista = 0;
let versaoAplicada = 0;

export async function sincronizarConversas(): Promise<void> {
  const versao = ++versaoDaLista;
  const r = await api.dmConversations().catch(() => null);
  // Uma consulta anterior ao bloqueio pode voltar quando a nova lista já está na tela.
  if (versao < versaoAplicada) return;
  versaoAplicada = versao;
  if (r === null) {
    useDmStore.getState().listaFalhou();
    return;
  }
  useDmStore.getState().setConversas(r.conversations);
  void sincronizarEmComum();
}

/** §31.16.3 — o teto de chaves por `query.sharedCommunities`. */
const MAX_CHAVES_EM_COMUM = 500;
let emComumEmVoo = false;
let emComumDeNovo = false;

/**
 * `query.sharedCommunities` (emenda de 2026-12-10) — QUEM é cada par, pelas comunidades que
 * temos em comum, numa consulta só para a lista inteira.
 *
 * Os gatilhos chegam em rajada (um `members.changed` por op de membro, mais a lista de
 * conversas que se refaz junto): com uma consulta em voo, os pedidos seguintes viram UMA
 * releitura no fim, e a resposta nunca é de uma lista mais velha que a da tela.
 */
export async function sincronizarEmComum(): Promise<void> {
  if (emComumEmVoo) {
    emComumDeNovo = true;
    return;
  }
  emComumEmVoo = true;
  try {
    do {
      emComumDeNovo = false;
      const chaves = [...new Set(useDmStore.getState().conversas.map((c) => c.peer.key))].slice(
        0,
        MAX_CHAVES_EM_COMUM,
      );
      if (chaves.length === 0) {
        useDmStore.getState().setEmComum({});
        continue;
      }
      const r = await api.sharedCommunities(chaves).catch(() => null);
      if (r !== null) useDmStore.getState().setEmComum(r);
    } while (emComumDeNovo);
  } finally {
    emComumEmVoo = false;
  }
}

export async function sincronizarPrefsDm(): Promise<void> {
  const r = await api.dmPrefs().catch(() => null);
  if (r === null) return;
  useDmStore.getState().setContactPolicy(r.contactPolicy);
}

/** Abre uma conversa: detalhe, mensagens e `dm.activate`, que procura a outra pessoa já. */
export async function abrirConversa(conversationId: string): Promise<void> {
  const store = useDmStore.getState();
  const alvo = store.conversas.find(c => c.conversationId === conversationId);
  if (alvo?.state === "blocked") useDmStore.setState({ filtro: "bloqueadas" });
  else if (store.filtro === "bloqueadas" || (store.filtro === "favoritas" && !useSettingsStore.getState().dmAgenda.itens[conversationId]?.favorito))
    useDmStore.setState({ filtro: "todas" });
  store.setAtiva(conversationId);
  store.setFalhouAoCarregar(conversationId, false);
  void api.dmActivate(conversationId).catch(() => null);
  await Promise.all([recarregarDetalhe(conversationId), relerConversa(conversationId)]);
}

/**
 * Quem sabe que se leu é a tela: a conversa no fim, com a janela na frente. O núcleo marca até a última que
 * ele tem, e a contagem dele volta por `dm.unreadChanged`.
 */
export function marcarConversaLida(conversationId: string): void {
  useDmStore.getState().marcarLida(conversationId);
  void api.dmMarkRead(conversationId).catch(() => {});
}

/** Voltar às conversas volta à última aberta, como a comunidade volta ao último canal. */
export async function reabrirUltimaConversa(): Promise<void> {
  const { ativa, ultima, conversas } = useDmStore.getState();
  if (ativa !== null || ultima === null) return;
  if (!conversas.some((c) => c.conversationId === ultima && c.state !== "left")) return;
  await abrirConversa(ultima);
}

export async function recarregarDetalhe(conversationId: string): Promise<void> {
  const d = await api.dmConversation(conversationId).catch(() => null);
  if (d === null) return;
  if (useDmStore.getState().ativa !== conversationId) return;
  useDmStore.getState().setDetalhe(d);
}

function lerPagina(conversationId: string, cursor?: string): Promise<DmMessagesPage | null> {
  return api
    .dmMessages({
      conversationId,
      limit: PAGINA,
      direction: "before",
      ...(cursor !== undefined ? { cursor } : {}),
    })
    .catch(() => null);
}

/**
 * As conversas com algo a reler, e a partir de que lugar (`ordSum`) o que a tela guarda delas pode ter mudado: `Infinity`
 * quando só chegou coisa no fim.
 */
const aReler = new Map<string, number>();
const pedirReleitura = (conversationId: string, desde: number): void =>
  void aReler.set(conversationId, Math.min(desde, aReler.get(conversationId) ?? Infinity));

const leituraDe = (conversationId: string): string => `dm:${conversationId}`;
const carregadas = (conversationId: string): readonly DmMessageDto[] =>
  useDmStore.getState().porConversa[conversationId]?.mensagens ?? [];
const paraTras = (p: DmMessagesPage) => ({ cursorAnterior: p.nextCursor, temMais: p.hasMore });

/** Antes de `primeira` ainda há o que reler, do que a tela tem? */
function faltaReler(naTela: readonly DmMessageDto[], primeira: DmMessageDto | undefined, mudouDesde: number): boolean {
  const antiga = naTela[0];
  const nova = naTela.at(-1);
  if (antiga === undefined || nova === undefined || primeira === undefined) return false;
  // Chegou mais que uma página de uma vez: sem alcançar o que estava na tela, ficaria um vão no meio.
  if (compararMensagens(primeira, nova) > 0) return true;
  return primeira.ordSum >= mudouDesde && compararMensagens(primeira, antiga) > 0;
}

/**
 * Relê a conversa do fim até onde ela pode ter mudado, e troca de uma vez: quem olha nunca a vê pela metade. O lugar de
 * uma mensagem não muda depois de escrita (§31.6); o que muda é o que entra entre elas e o que se faz com cada uma.
 */
export async function relerConversa(conversationId: string, desde = Infinity): Promise<void> {
  pedirReleitura(conversationId, desde);
  await comExclusao(leituraDe(conversationId), async () => {
    const mudouDesde = aReler.get(conversationId) ?? Infinity;
    aReler.delete(conversationId);
    let relidas: readonly DmMessageDto[] = [];
    let pagina: DmMessagesPage | null = null;
    let falta = true;
    for (let lidas = 0; falta && lidas < PAGINAS_RELIDAS; lidas += 1) {
      pagina = await lerPagina(conversationId, pagina?.nextCursor);
      if (pagina === null) break;
      relidas = [...pagina.messages, ...relidas];
      falta = pagina.hasMore && faltaReler(carregadas(conversationId), relidas[0], mudouDesde);
    }
    const { porConversa, setCarregada, avancarLeitura, avancarEntrega, setFalhouAoCarregar } = useDmStore.getState();
    const naTela = porConversa[conversationId];
    if (pagina === null) {
      pedirReleitura(conversationId, mudouDesde);
      // Com a conversa na tela, a releitura que falhou não apaga o que já se lê.
      if (naTela === undefined) setFalhouAoCarregar(conversationId, true);
      return;
    }
    const [primeira] = relidas;
    // O que vem antes das relidas não mudou: fica, e o histórico continua a partir dali.
    const antes =
      falta || !pagina.hasMore || naTela === undefined || primeira === undefined
        ? []
        : naTela.mensagens.filter((m) => compararMensagens(m, primeira) < 0);
    avancarLeitura(conversationId, pagina.readUpTo);
    avancarEntrega(conversationId, pagina.deliveredUpTo);
    setCarregada(
      conversationId,
      antes.length > 0 ? { ...naTela!, mensagens: [...antes, ...relidas] } : { mensagens: relidas, ...paraTras(pagina) },
    );
  });
}

/** A página anterior ao que está na tela. `false`: ela não veio. */
export async function carregarAnteriores(conversationId: string): Promise<boolean> {
  const cursor = useDmStore.getState().porConversa[conversationId]?.cursorAnterior;
  if (cursor === undefined) return true;
  const pagina = await lerPagina(conversationId, cursor);
  if (pagina === null) return false;
  const { porConversa, setCarregada } = useDmStore.getState();
  const naTela = porConversa[conversationId];
  // A conversa andou enquanto esta página vinha: ela já não continua de onde a tela está.
  if (naTela?.cursorAnterior === cursor) {
    setCarregada(conversationId, { mensagens: [...pagina.messages, ...naTela.mensagens], ...paraTras(pagina) });
  }
  return true;
}

/** Algo mudou de `desde` em diante. A que está na tela é relida já; a que só está guardada, quando se voltar a ela. */
function conversaMudou(conversationId: string, desde = Infinity): Promise<void> {
  const { ativa, porConversa } = useDmStore.getState();
  if (ativa === conversationId) return relerConversa(conversationId, desde);
  if (porConversa[conversationId] !== undefined) pedirReleitura(conversationId, desde);
  return Promise.resolve();
}

/** Relê UMA mensagem das que a tela tem. */
async function relerMensagem(conversationId: string, messageId: string): Promise<void> {
  const naTela = carregadas(conversationId).find((m) => m.id === messageId);
  if (naTela === undefined) return;
  const m = await api.dmMessage({ conversationId, messageId }).catch(() => undefined);
  if (m === undefined) pedirReleitura(conversationId, naTela.ordSum);
  else if (m !== null) useDmStore.getState().aplicarMensagem(conversationId, m);
}

/** Esta mensagem mudou, e com ela o trecho que as respostas a ela mostram. */
function mensagemMudou(conversationId: string, messageId: string): void {
  const mudaram = carregadas(conversationId).filter((m) => m.id === messageId || m.replyTo?.messageId === messageId);
  // Uma leitura no ar pode já ter passado por ela, com o que ela dizia antes.
  const lendo = emConsulta(leituraDe(conversationId)) !== undefined;
  if (lendo || useDmStore.getState().ativa !== conversationId) {
    void conversaMudou(conversationId, mudaram[0]?.ordSum ?? (lendo ? 0 : Infinity));
  } else for (const m of mudaram) void relerMensagem(conversationId, m.id);
}

/* ─── Os eventos de §31.16.2 ──────────────────────────────────────────────── */

export function assinarDm(): void {
  const ativa = (): string | null => useDmStore.getState().ativa;
  const daAtiva = (d: unknown): boolean =>
    (d as { conversationId?: string })?.conversationId === ativa();

  // Um pedido novo muda a lista e pode ter atingido o teto de §31.9 regra 4 — que **tem**
  // de aparecer: não há descarte silencioso do mais antigo, então um teto invisível seria
  // um pedido perdido sem ninguém saber.
  cliente.subscribe("dm.requested", () => {
    // Um pedido é alguém falando comigo pela primeira vez: não há conversa a silenciar
    // ainda, e por isso o `null` — só o interruptor global de §15.4 decide.
    notificarConversa(null);
    void sincronizarConversas();
  });
  cliente.subscribe("dm.conversationChanged", (d) => {
    void sincronizarConversas();
    if (daAtiva(d)) void recarregarDetalhe((d as { conversationId: string }).conversationId);
  });

  // §31.16.3 `query.sharedCommunities` (emenda de 2026-12-10) não tem evento próprio: "em
  // comum" muda quando alguém entra, sai ou é banido (`members.changed`), quando o nome de
  // uma comunidade muda, e quando eu entro ou saio de uma.
  for (const topico of ["members.changed", "community.changed", "community.joined", "community.left"]) {
    cliente.subscribe(topico, () => void sincronizarEmComum());
  }

  cliente.subscribe("dm.appended", (d) => {
    const ev = d as { conversationId: string; hasIncoming?: boolean };
    // Um lote só meu não é notícia para mim (§31.16.2).
    if (ev.hasIncoming === true) notificarConversa(ev.conversationId);
    // Primeiro a mensagem, depois a contagem: a conversa aberta é lida quando as duas estão na tela.
    void conversaMudou(ev.conversationId).then(sincronizarConversas);
  });

  cliente.subscribe("dm.messageUpdated", (d) => {
    const { conversationId, messageId, fields } = d as EvDmMessageUpdated;
    mensagemMudou(conversationId, messageId);
    // A prévia da lista é a da última mensagem, e a edição dela não tem outro aviso. Reação não a muda.
    if (!fields?.every((campo) => campo === "reactions")) void sincronizarConversas();
  });

  // §31.13 — as duas escreveram ao mesmo tempo, e o que chegou entrou antes do que já estava na tela.
  cliente.subscribe("dm.reordered", (d) => {
    const { conversationId, fromOrdSum } = d as EvDmReordered;
    void conversaMudou(conversationId, fromOrdSum);
  });
  // Quem lê no fim não rolaria até as que entraram no meio: a tela diz quantas são e leva até elas.
  cliente.subscribe("dm.late", (d) => {
    const { conversationId, messageIds } = d as EvDmLate;
    void conversaMudou(conversationId).then(() => useDmStore.getState().avisarAtrasadas(conversationId, messageIds));
  });

  cliente.subscribe("dm.delivered", (d) => {
    const { conversationId, deliveredUpTo } = d as EvDmDelivered;
    useDmStore.getState().avancarEntrega(conversationId, deliveredUpTo);
  });

  cliente.subscribe("dm.sync", (d) => {
    void sincronizarConversas();
    if (daAtiva(d)) void recarregarDetalhe((d as { conversationId: string }).conversationId);
  });
  cliente.subscribe("dm.desynced", (d) => {
    if (daAtiva(d)) void recarregarDetalhe((d as { conversationId: string }).conversationId);
  });
  cliente.subscribe("dm.forked", (d) => {
    if (daAtiva(d)) void recarregarDetalhe((d as { conversationId: string }).conversationId);
  });
  cliente.subscribe("dm.partialInterpretation", (d) => {
    if (daAtiva(d)) void recarregarDetalhe((d as { conversationId: string }).conversationId);
  });

  cliente.subscribe("dm.unreadChanged", () => void sincronizarConversas());

  // TTL de 5 s aplicado aqui: o núcleo emite o pulso, e quem apaga o indicador é a tela.
  cliente.subscribe("dm.typing", (d) => {
    const ev = d as { conversationId: string; on: boolean };
    const store = useDmStore.getState();
    const anterior = temporizadoresDeDigitacao.get(ev.conversationId);
    if (anterior !== undefined) window.clearTimeout(anterior);
    store.setDigitando(ev.conversationId, ev.on);
    if (!ev.on) return;
    temporizadoresDeDigitacao.set(
      ev.conversationId,
      window.setTimeout(() => {
        useDmStore.getState().setDigitando(ev.conversationId, false);
        temporizadoresDeDigitacao.delete(ev.conversationId);
      }, TYPING_TTL_MS),
    );
  });
}

/* ─── Os comandos (§31.16.1) ──────────────────────────────────────────────── */

/**
 * §15.2 passo 5 — os dois códigos em que o comando pode ter sido executado sem a resposta chegar: o núcleo reiniciou com ele
 * no ar, ou a resposta passou do prazo e o núcleo seguiu processando (§15.1 r. 6). O que se escreve na conversa se repete até
 * ter resposta (`escreve`); nestes outros, quem diz o que aconteceu é a conversa relida.
 */
const DESFECHO_INCERTO: Readonly<Record<string, string>> = {
  E_CORE_RESTARTED: "O Uniduni reiniciou antes de confirmar. Confira na conversa se aconteceu antes de repetir.",
  E_TIMEOUT: "A resposta demorou e não dá para saber se aconteceu. Confira na conversa antes de repetir.",
};

/**
 * §31.18 — o teto de `P2P_DM_MAX_CONVERSATIONS` é o único `E_LIMIT_EXCEEDED` que `dm.open` e
 * `dm.accept` devolvem. Ele acendia a faixa de "fila de pedidos cheia", que é outro teto: o
 * de pedidos recebidos (§31.9 regra 4) é recusado do lado de quem recebe e não chega a
 * comando nenhum, e a superfície dele espera um sinal do núcleo (B92).
 */
export const TEXTO_TETO_DE_CONVERSAS =
  "Você chegou ao limite de conversas desta conta. Esqueça uma para começar ou aceitar outra.";

/**
 * As recusas cuja frase comum serve numa conversa de dois. As outras falam de cargo, de canal
 * ou de comunidade, e aqui diriam uma coisa que não existe: nelas fica só o que falhou.
 */
const MOTIVO_VALE_NA_DIRETA: ReadonlySet<string> = new Set([
  "E_ATTACHMENT_TOO_LARGE",
  "E_BLOB_NOT_STAGED",
  "E_FILE_UNREADABLE",
  "E_MESSAGE_DELETED",
  "E_NO_PORT",
  "E_PAYLOAD_TOO_LARGE",
  "E_RATE_LIMITED",
  "E_REACTION_LIMIT",
  "E_UNKNOWN_COMMAND",
]);

function avisar(erro: unknown, quando: string): void {
  const code = (erro as { code?: string })?.code;
  if (code === "E_LIMIT_EXCEEDED") {
    useToastStore.getState().showToast(TEXTO_TETO_DE_CONVERSAS, "error");
    return;
  }
  const incerto = code !== undefined ? DESFECHO_INCERTO[code] : undefined;
  if (incerto !== undefined) {
    useToastStore.getState().showToast(incerto, "warning");
    return;
  }
  // B65 (emenda de 2026-12-01) — a conversa direta grava no core desta máquina (§31.10): o
  // disco cheio é o daqui, e a faixa do shell diz o resto.
  if (code === "E_STORAGE_FULL") {
    useToastStore.getState().showToast(`${quando}: faltou espaço em disco neste computador.`, "error");
    return;
  }
  const motivo =
    code === "E_VERSION_UNSUPPORTED"
      ? TEXTO_CONVERSA_DESATUALIZADA
      : code !== undefined && MOTIVO_VALE_NA_DIRETA.has(code)
        ? motivoDaRecusa(code)
        : null;
  useToastStore.getState().showToast(motivo === null ? `${quando}.` : `${quando}. ${motivo}`, "error");
}

/**
 * §31.16.1 `dm.open` — a única forma de **começar** uma conversa.
 *
 * `dm.open` é **derivado, nunca atribuído** (§31.2 regra 1): a mesma chave devolve sempre o
 * mesmo `conversationId`, e chamá-lo para quem já está na lista é idempotente — devolve a
 * conversa que existe em vez de criar outra.
 *
 * A conversa é aberta em seguida, e não só sincronizada: quem colou uma chave quer falar,
 * e deixá-la escolher de novo na lista o que acabou de pedir seria trabalho a troco de
 * nada. Abrir **não** aceita nada (§31.9 regra 1 vale só do lado de quem recebe): aqui o
 * estado nasce `pending-out`, que é local e reversível por `dm.forget`.
 */
export async function abrirConversaCom(peerKey: string): Promise<string | null> {
  try {
    const r = await api.dmOpen(peerKey);
    await sincronizarConversas();
    await abrirConversa(r.conversationId);
    return r.conversationId;
  } catch (erro) {
    avisar(erro, "Não foi possível abrir a conversa");
    return null;
  }
}

export async function aceitarConversa(conversationId: string): Promise<void> {
  try {
    await api.dmAccept(conversationId);
    // Aceitar é o que cria o meu core (§31.9 regra 1): a lista muda de forma, não só de
    // rótulo, e a entrega só passa a ser observável a partir daqui.
    await sincronizarConversas();
  } catch (erro) {
    avisar(erro, "Não foi possível aceitar");
  }
}

/**
 * §31.15 (emenda de 2026-09-05) — **bloquear e esquecer encerram a chamada desta conversa.**
 *
 * Sem isto, bloquear alguém no meio de uma chamada deixava a `RTCPeerConnection` de pé e o
 * microfone e a câmera capturando: a mídia é ponta a ponta (§17.2) e não passa pelo canal
 * que o bloqueio fecha. Em `esquecer` era pior — a conversa some da lista, a tela volta para
 * "Escolha uma conversa" e com ela some o único botão de desligar que existia (ele mora no
 * cabeçalho da conversa), deixando uma chamada órfã que ainda recusa a próxima com "Você já
 * está numa chamada" (§15.4).
 *
 * No bloqueio, `desligar()` vem **antes** do comando, de propósito: ele manda `dm.callLeave`, e
 * depois de bloquear o canal `p2p-dm/1` não autoriza mais nada (§31.8(4)) — o par ficaria com a
 * chamada de pé contra quem acabou de bloqueá-lo. Esquecer pede confirmação na caixa do sistema
 * (§15.3), e quem desiste ali não pode perder a chamada: lá ele vem depois, e a saída que o par vê
 * é a do núcleo, que a anuncia antes de esquecer. Aqui o que se desliga é o dispositivo.
 */
async function encerrarChamadaDe(conversationId: string): Promise<void> {
  if (useDmCallStore.getState().conversationId !== conversationId) return;
  await desligar();
}

export async function bloquearConversa(conversationId: string): Promise<void> {
  try {
    await encerrarChamadaDe(conversationId);
    await api.dmBlock(conversationId);
    await sincronizarConversas();
    if (useDmStore.getState().ativa === conversationId) useDmStore.setState({ filtro: "bloqueadas" });
  } catch (erro) {
    avisar(erro, "Não foi possível bloquear");
  }
}

export async function desbloquearConversa(conversationId: string): Promise<void> {
  try {
    await api.dmUnblock(conversationId);
    await sincronizarConversas();
    if (useDmStore.getState().ativa === conversationId) {
      useDmStore.setState({ filtro: "todas" });
      await abrirConversa(conversationId);
    }
  } catch (erro) {
    avisar(erro, "Não foi possível desbloquear");
  }
}

/** `true` quando ela foi esquecida: o rascunho mora na tela, e só some então. */
export async function esquecerConversa(conversationId: string): Promise<boolean> {
  try {
    const contato = useDmStore.getState().conversas.find(c => c.conversationId === conversationId);
    await api.dmForget(conversationId);
    await encerrarChamadaDe(conversationId);
    useDmStore.getState().limpar(conversationId);
    aReler.delete(conversationId);
    // B63(b) — o mudo morre com a conversa: sem isto o mapa cresceria com histórico.
    useSettingsStore.getState().setDmMuted(conversationId, false);
    // O nome que eu dei ao contato também: esquecer é apagar desta máquina (L-25), e um
    // nome que sobrevivesse voltaria sozinho se a pessoa escrevesse de novo.
    const prefs = useSettingsStore.getState();
    prefs.setDmNomeDoContato(conversationId, contato?.state === "blocked"
      ? prefs.dmNomeDoContato[conversationId] ?? contato.peer.displayName : null);
    removerDaAgenda(conversationId);
    await sincronizarConversas();
    return true;
  } catch (erro) {
    // §15.3 — desistir na caixa do sistema é desfecho normal, não falha.
    if ((erro as { code?: string }).code !== "E_CANCELLED") avisar(erro, "Não foi possível esquecer a conversa");
    return false;
  }
}

/** Um pedido de escrita, com o mesmo nome até ter resposta: o núcleo pode cair com ele no ar. */
function escreve<T>(pede: (clientRef: string) => Promise<T>): Promise<T> {
  const clientRef = crypto.randomUUID();
  return ateResponder(() => pede(clientRef));
}

/**
 * §31.10 — **síncrono, com o registro já no log**. Não há `opId`, não há desfecho por
 * evento e não há fila: ou a promessa resolve e a mensagem é final, ou ela rejeita e nada foi
 * escrito. Por isso o erro vira toast e não uma linha "falhou" na conversa — uma linha assim
 * seria um estado de outbox, e §31.11 não declara nenhum. O texto fica no compositor:
 * apagá-lo perderia o que não foi escrito.
 */
export async function enviarMensagem(
  conversationId: string,
  content: string,
  anexo?: StagedAttachmentDto,
  replyToId?: string,
): Promise<boolean> {
  try {
    await escreve((clientRef) => api.dmSend({
      conversationId,
      content,
      ...(anexo !== undefined ? { attachment: anexo } : {}),
      ...(replyToId !== undefined ? { replyToId } : {}),
      clientRef,
    }));
    // O aviso dela vem antes desta resposta, e a conversa já está sendo relida: o campo se esvazia com ela na tela.
    await emConsulta(leituraDe(conversationId));
    return true;
  } catch (erro) {
    avisar(erro, "A mensagem não foi escrita");
    return false;
  }
}

/**
 * `true` quando a edição foi escrita. Como em `enviarMensagem`, não há fila que guarde o texto
 * recusado (§31.10): quem chamou só fecha o editor com `true`, senão ele se perde.
 */
export async function editarMensagem(
  conversationId: string,
  messageId: string,
  content: string,
): Promise<boolean> {
  try {
    await escreve((clientRef) => api.dmEdit({ conversationId, messageId, content, clientRef }));
    // O editor dá lugar ao texto novo, e não ao antigo por um quadro.
    await relerMensagem(conversationId, messageId);
    return true;
  } catch (erro) {
    avisar(erro, "Não foi possível editar");
    return false;
  }
}

export async function apagarMensagem(
  conversationId: string,
  messageId: string,
): Promise<void> {
  try {
    await escreve((clientRef) => api.dmDelete({ conversationId, messageId, clientRef }));
  } catch (erro) {
    avisar(erro, "Não foi possível apagar");
  }
}

export async function reagir(
  conversationId: string,
  messageId: string,
  emoji: string,
  present: boolean,
): Promise<void> {
  try {
    await escreve((clientRef) => api.dmReact({ conversationId, messageId, emoji, present, clientRef }));
  } catch (erro) {
    avisar(erro, "Não foi possível reagir");
  }
}

/**
 * §31.16.1 — o perfil é **por conversa**: não há comunidade de onde herdar um. O piso de
 * §31.7.5 (2 a 32 code points) é validação de formulário; um nome vazio faria o `dmFold`
 * recusar o registro e marcar o lado inteiro como `invalid`.
 */
export async function definirPerfil(
  conversationId: string,
  displayName: string,
): Promise<void> {
  try {
    await api.dmSetProfile({ conversationId, displayName });
    await sincronizarConversas();
  } catch (erro) {
    avisar(erro, "Não foi possível salvar o nome");
  }
}

export async function definirPoliticaDeContato(
  policy: "anyone" | "shared-community",
): Promise<void> {
  try {
    await api.dmSetContactPolicy(policy);
    useDmStore.getState().setContactPolicy(policy);
  } catch (erro) {
    avisar(erro, "Não foi possível salvar a preferência");
  }
}

export async function avisarDigitacao(conversationId: string, on: boolean): Promise<void> {
  await api.dmSetTyping({ conversationId, on }).catch(() => undefined);
}

/**
 * §15.2 4d — o núcleo é outro, ou se perdeu um aviso de conversa direta. Não dá para saber o que mudou: relê-se a lista, a
 * conversa que está na tela e, quando se voltar a elas, as que estão guardadas.
 */
export function resyncDm(motivo: MotivoResync): void {
  const outroNucleo = motivo.tipo === "epoch";
  if (!outroNucleo && !(motivo.tipo === "stale" && motivo.topic.startsWith("dm."))) return;
  void sincronizarConversas();
  for (const id of Object.keys(useDmStore.getState().porConversa)) pedirReleitura(id, 0);
  if (outroNucleo) {
    void sincronizarPrefsDm();
    for (const timer of temporizadoresDeDigitacao.values()) window.clearTimeout(timer);
    temporizadoresDeDigitacao.clear();
    // A marca que se fez com o núcleo caindo pode não ter chegado a ele: vale a que ele tem.
    useDmStore.setState({ digitando: {}, leuAte: {} });
  }
  const { ativa } = useDmStore.getState();
  if (ativa === null) return;
  // O núcleo novo ainda não sabe que a pessoa desta conversa é a que se quer encontrar já.
  if (outroNucleo) void api.dmActivate(ativa).catch(() => null);
  void recarregarDetalhe(ativa);
  void relerConversa(ativa);
}
