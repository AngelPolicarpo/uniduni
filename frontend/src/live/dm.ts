import { api, cliente } from "../ipc/api";
import { desligar } from "./dmVoz";
import { motivoDaRecusa } from "./recusas";
import { TEXTO_CONVERSA_DESATUALIZADA, compararMensagens } from "../features/dm/dmRegras";
import { useDmCallStore } from "../store/dmCallStore";
import { useDmStore } from "../store/dmStore";
import { useSettingsStore } from "../store/settingsStore";
import { useToastStore } from "../store/toastStore";
import { notificarConversa } from "./sons";
import type { DmMessageDto, DmMessagesPage, EvDmMessageUpdated, StagedAttachmentDto } from "../ipc/dto";
import type { MotivoResync } from "./sessao";

/**
 * A ponte entre a superfície IPC-R de §31.16 e a store de DM — U-33 / B60.
 *
 * O contrato desta camada é o de §15.1 regra 5: **evento é sinal para reconsultar**,
 * nenhum deles aplica payload direto na store. Há uma exceção declarada, e ela é o
 * ponto todo de §31.13:
 *
 *   `dm.reordered` **não** é sinal opcional. A história mudou de ordem a partir de
 *   `fromOrdSum`, e a lista já renderizada deixou de ser a corrente. Aqui o payload é
 *   aplicado na hora — a faixa é descartada — e só depois vem a reconsulta. Tratá-lo
 *   como os outros onze deixaria a tela mostrando uma história que não existe mais até a
 *   query voltar.
 */

/** §31.16.1 — quantas mensagens a página traz. O núcleo tem o teto real de §31.18. */
const PAGINA = 50;

/** §31.16.1 `dm.typing` — TTL de 5 s, e é o renderer quem o aplica. */
const TYPING_TTL_MS = 5_000;

const temporizadoresDeDigitacao = new Map<string, number>();

export async function sincronizarConversas(): Promise<void> {
  const r = await api.dmConversations().catch(() => null);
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

/**
 * Abre uma conversa: detalhe, primeira página e `dm.activate`.
 *
 * `dm.activate` não é cosmético — §31.16.1 o usa para decidir a **residência do
 * projetor**: a conversa em foco consome lote, as demais ficam montadas e paradas. Sem
 * ele, cada conversa aberta uma vez continuaria consumindo para sempre.
 */
export async function abrirConversa(conversationId: string): Promise<void> {
  const store = useDmStore.getState();
  store.setAtiva(conversationId);
  store.setFalhouAoCarregar(conversationId, false);
  await api.dmActivate(conversationId).catch(() => null);
  const [, pagina] = await Promise.all([
    recarregarDetalhe(conversationId),
    carregarMensagens(conversationId),
  ]);
  // A28 — a marca de leitura é do topo da ordem canônica agora, e a contagem vira 0 por
  // construção. Depois de carregar, senão marcaria como lido o que a tela ainda não tem.
  //
  // **E só se a tela realmente ficou com ela.** As duas guardas abaixo são o mesmo defeito
  // em duas formas: `markRead` zera por watermark (§31.16.1), não por "o que apareceu", e
  // zerar sem ter mostrado nada apaga o selo de mensagens que ninguém viu.
  //
  //   1. A página falhou (rede, IPC, conversa que sumiu). `carregarMensagens` engole a
  //      recusa por desenho — a tela continua legível com o que já tinha —, mas engolir a
  //      falha e marcar como lida é apagar o selo de uma conversa que não abriu.
  //   2. Quem abriu já trocou de conversa. `recarregarDetalhe` sempre teve esta guarda; o
  //      `markRead` não tinha, e clicar em A e logo em B zerava o selo de A.
  if (!pagina) return;
  if (useDmStore.getState().ativa !== conversationId) return;
  await api.dmMarkRead(conversationId).catch(() => null);
}

export async function fecharConversa(): Promise<void> {
  useDmStore.getState().setAtiva(null);
  await api.dmActivate(null).catch(() => null);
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

/** `true` quando a página chegou. A recusa é engolida (a tela segue legível), mas ela é **fato**. */
export async function carregarMensagens(
  conversationId: string,
  cursor?: string,
): Promise<boolean> {
  const pagina = await lerPagina(conversationId, cursor);
  if (pagina === null) {
    if (cursor === undefined) useDmStore.getState().setFalhouAoCarregar(conversationId, true);
    return false;
  }
  useDmStore.getState().aplicarPagina(conversationId, pagina.messages, {
    ...(cursor !== undefined ? { cursor } : {}),
    ...(pagina.nextCursor !== undefined ? { cursorAnterior: pagina.nextCursor } : {}),
    temMais: pagina.hasMore,
    // §31.16.3 (emenda de 2026-09-05) — o corte do divisor de "Novas mensagens" de U-33.
    // Ele é **congelado na abertura** pela store: `dm.markRead` avança o watermark do
    // núcleo logo em seguida, e um corte que seguisse o watermark sumiria no mesmo quadro
    // em que apareceu.
    corte: { ordSum: pagina.lastReadOrdSum, authorKey: pagina.lastReadAuthorKey },
  });
  return true;
}

/**
 * Relê o que está carregado, da mais nova até `ate`, para quando não se sabe QUAL mensagem mudou:
 * a entrega (§31.11) e os eventos perdidos (§15.2 4d). A página mais nova não alcança o que a
 * pessoa carregou rolando para cima, e lá o estado velho ficava na tela.
 */
async function relerAte(conversationId: string, ate: DmMessageDto | undefined): Promise<void> {
  if (ate === undefined) return;
  let cursor: string | undefined;
  do {
    const pagina = await lerPagina(conversationId, cursor);
    const primeira = pagina?.messages[0];
    if (pagina === null || primeira === undefined) return;
    useDmStore.getState().aplicarMensagens(conversationId, pagina.messages);
    cursor = compararMensagens(primeira, ate) > 0 ? pagina.nextCursor : undefined;
  } while (cursor !== undefined);
}

/** A página mais nova, com o que chegou, e tudo o que já estava carregado acima dela. */
async function relerConversa(conversationId: string): Promise<void> {
  const maisAntiga = useDmStore.getState().porConversa[conversationId]?.mensagens[0];
  if (await carregarMensagens(conversationId)) await relerAte(conversationId, maisAntiga);
}

/** Relê UMA mensagem, esteja onde estiver no que já foi carregado. */
async function relerMensagem(conversationId: string, messageId: string): Promise<void> {
  const cheia = await api.dmMessage({ conversationId, messageId }).catch(() => null);
  if (cheia === null) return;
  const { reactions, replyTo, attachment: _anexo, ...mensagem } = cheia;
  useDmStore.getState().aplicarMensagens(conversationId, [mensagem]);
  useDmStore.getState().setComplemento(messageId, { reactions, ...(replyTo !== undefined ? { replyTo } : {}) });
}

/* ─── Os doze eventos de §31.16.2 ─────────────────────────────────────────── */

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

  /**
   * A conversa **em foco** não acumula não lidas, e é aqui que isso acontece.
   *
   * O núcleo conta por watermark (§31.12/A28): a mensagem que chega fica acima da marca e
   * entra na contagem, tenha ou não uma tela mostrando-a. Sem remarcar, a conversa aberta
   * ganhava selo de "1 não lida" sobre si mesma, e ele só sumia ao fechar e reabrir.
   *
   * `hasIncoming` é a guarda, e é para isto que §31.16.2 o declara (emenda de 2026-09-05):
   * um lote só meu não tem o que marcar como lido, e remarcar nele seria uma escrita no
   * manifest a cada tecla enviada. A ordem também é a de `abrirConversa` — carregar
   * primeiro, marcar depois —, porque a marca é do topo da ordem canônica.
   */
  cliente.subscribe("dm.appended", (d) => {
    void sincronizarConversas();
    const ev = d as { conversationId: string; hasIncoming?: boolean };
    // O aviso sonoro usa a MESMA guarda da remarcação, e pela mesma razão: um lote só meu
    // não é notícia para mim. Ele fica **fora** do `daAtiva` de propósito — é justamente a
    // conversa que não está aberta que precisa avisar (`frontend.md` §10 3.1a).
    if (ev.hasIncoming === true) notificarConversa(ev.conversationId);
    if (!daAtiva(d)) return;
    void carregarMensagens(ev.conversationId).then((ok) => {
      if (!ok || ev.hasIncoming !== true) return;
      if (useDmStore.getState().ativa !== ev.conversationId) return;
      return api.dmMarkRead(ev.conversationId).catch(() => null);
    });
  });

  cliente.subscribe("dm.messageUpdated", (d) => {
    const { conversationId, messageId, fields } = d as EvDmMessageUpdated;
    const { porConversa, complementos } = useDmStore.getState();
    // Com a conversa fechada também conta: o que já se leu dela fica guardado e volta à tela.
    const guardada =
      complementos[messageId] !== undefined ||
      porConversa[conversationId]?.mensagens.some((m) => m.id === messageId) === true;
    if (guardada) void relerMensagem(conversationId, messageId);
    else if (daAtiva(d)) void carregarMensagens(conversationId);
    // A prévia da lista é a da última mensagem, e a edição dela não tem outro aviso. Reação não a muda.
    if (!fields?.every((campo) => campo === "reactions")) void sincronizarConversas();
    // A citação vem da consulta de quem respondeu, e não da mensagem citada.
    for (const [resposta, { replyTo }] of Object.entries(complementos)) {
      if (replyTo?.messageId === messageId) void carregarComplemento(conversationId, resposta);
    }
  });

  /**
   * A exceção. Descartar a faixa é síncrono e obrigatório (§31.13); a reconsulta vem
   * depois. Ver o cabeçalho deste arquivo.
   */
  cliente.subscribe("dm.reordered", (d) => {
    const ev = d as { conversationId: string; fromOrdSum: number };
    useDmStore.getState().reordenar(ev.conversationId, ev.fromOrdSum);
    if (ev.conversationId === ativa()) void carregarMensagens(ev.conversationId);
  });

  // §31.11 — a entrega é derivada do `ack` do par, e muda o rótulo das MINHAS mensagens.
  cliente.subscribe("dm.delivered", (d) => {
    const { conversationId } = d as { conversationId: string };
    if (daAtiva(d)) void recarregarDetalhe(conversationId);
    // Só há o que mudar da mais antiga ainda sem entrega para cá.
    const carregadas = useDmStore.getState().porConversa[conversationId]?.mensagens;
    void relerAte(conversationId, carregadas?.find((m) => m.delivery === "written"));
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
 * §15.2 passo 5 (emenda de 2026-12-01, B18) — os dois códigos em que o comando pode ter sido
 * executado sem a resposta chegar: o núcleo reiniciou com ele em voo, ou a resposta estourou o
 * prazo e o núcleo seguiu processando (§15.1 r. 6). A conversa direta não tem fila nem
 * `clientRef` (§31.10) para dizer o que aconteceu; quem diz é a conversa relida — o reinício
 * a relê sozinho (§15.2 4d), e o evento do núcleo a relê no outro caso. Afirmar "não foi
 * escrita" ali era mentir na metade das vezes, e convidar a mandar a mesma mensagem duas vezes.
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
  } catch (erro) {
    avisar(erro, "Não foi possível bloquear");
  }
}

export async function desbloquearConversa(conversationId: string): Promise<void> {
  try {
    await api.dmUnblock(conversationId);
    await sincronizarConversas();
  } catch (erro) {
    avisar(erro, "Não foi possível desbloquear");
  }
}

/** `true` quando ela foi esquecida: o rascunho mora na tela, e só some então. */
export async function esquecerConversa(conversationId: string): Promise<boolean> {
  try {
    await api.dmForget(conversationId);
    await encerrarChamadaDe(conversationId);
    useDmStore.getState().limpar(conversationId);
    // B63(b) — o mudo morre com a conversa: sem isto o mapa cresceria com histórico.
    useSettingsStore.getState().setDmMuted(conversationId, false);
    // O nome que eu dei ao contato também: esquecer é apagar desta máquina (L-25), e um
    // nome que sobrevivesse voltaria sozinho se a pessoa escrevesse de novo.
    useSettingsStore.getState().setDmNomeDoContato(conversationId, null);
    await sincronizarConversas();
    return true;
  } catch (erro) {
    // §15.3 — desistir na caixa do sistema é desfecho normal, não falha.
    if ((erro as { code?: string }).code !== "E_CANCELLED") avisar(erro, "Não foi possível esquecer a conversa");
    return false;
  }
}

/**
 * §31.10 — **síncrono, com o registro já no log**. Não há `opId`, não há desfecho por
 * evento e não há o que retentar: ou a promessa resolve e a mensagem é final, ou ela
 * rejeita e nada foi escrito — **exceto** quando a rejeição é a resposta perdida
 * (`E_CORE_RESTARTED`, `E_TIMEOUT`), em que o registro pode estar no log e quem diz é a
 * conversa relida (`DESFECHO_INCERTO`, B18). Por isso o erro vira toast e não uma linha
 * "falhou" na conversa — uma linha assim seria um estado de outbox, e §31.11 não declara
 * nenhum. O texto fica no compositor nos dois casos: apagá-lo perderia o que não foi escrito.
 */
export async function enviarMensagem(
  conversationId: string,
  content: string,
  anexo?: StagedAttachmentDto,
  replyToId?: string,
): Promise<boolean> {
  try {
    await api.dmSend({
      conversationId,
      content,
      ...(anexo !== undefined ? { attachment: anexo } : {}),
      ...(replyToId !== undefined ? { replyToId } : {}),
    });
    await carregarMensagens(conversationId);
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
    await api.dmEdit({ conversationId, messageId, content });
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
    await api.dmDelete({ conversationId, messageId });
    await relerMensagem(conversationId, messageId);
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
    await api.dmReact({ conversationId, messageId, emoji, present });
    await carregarComplemento(conversationId, messageId);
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

/* ─── §31.14 — anexos, reusando §13 sem alteração ─────────────────────────── */

/*
 * **Não há `baixarAnexo` aqui**, e a ausência é a correção de 2026-09-05.
 *
 * Havia, e ele era metade do fluxo de §13.4: mandava `blob.download` e não escutava
 * `blob.progress`, `blob.completed`, `blob.peerLost`, `blob.unavailable` nem
 * `attachment.corrupt` — os cinco eventos que dizem o que aconteceu depois. Quem os escuta
 * é o `downloadStore` (§15.5, chaveado por `blobIdHex`), e §31.14 manda reutilizar o fluxo
 * de download **sem alteração**: o cartão da DM passou a usar o mesmo caminho do cartão da
 * comunidade, com o `conversationId` no slot do `communityId` (§31.1).
 */

/**
 * §31.16.3 — o anexo completo mora em `query.dmMessage`; a lista traz só `hasAttachment`.
 *
 * O desfecho é sempre **gravado**, e é isso que muda em relação a antes: uma query que
 * falhava saía daqui sem escrever nada, e o efeito do cartão — cujas dependências não
 * mudaram — nunca rodava de novo. O cartão ficava no bloco pulsante para sempre, sem erro,
 * sem botão e sem nova tentativa. `hasAttachment` e a linha de `dm_attachments` saem da
 * mesma tabela e do mesmo lote do projetor, então "existe na lista e não existe na query"
 * não é estado de replicação: é falha de consulta, e ela agora se anuncia.
 */
export async function carregarAnexo(
  conversationId: string,
  messageId: string,
): Promise<void> {
  const cheia = await api.dmMessage({ conversationId, messageId }).catch(() => null);
  const anexo = cheia?.attachment ?? null;
  useDmStore.getState().setAnexo(messageId, anexo);
}

/**
 * §31.16.3 — as reações e a citação, que a lista não traz. A linha pede as suas ao entrar na tela,
 * como a do canal faz com `query.message` (§15.6.1). A falha fica calada: a mensagem segue
 * legível, e o próximo evento dela pergunta de novo.
 */
export async function carregarComplemento(
  conversationId: string,
  messageId: string,
): Promise<void> {
  const cheia = await api.dmMessage({ conversationId, messageId }).catch(() => null);
  if (cheia === null) return;
  useDmStore.getState().setComplemento(messageId, {
    reactions: cheia.reactions,
    ...(cheia.replyTo !== undefined ? { replyTo: cheia.replyTo } : {}),
  });
}

/**
 * §15.2 4d — reconexão pós-crash e stale em tópicos de DM.
 *
 * Restabelece a residência do projetor ativo no núcleo novo via `dm.activate`
 * e reconsulta lista de conversas, preferências, detalhe e mensagens.
 */
export async function resyncDm(motivo: MotivoResync): Promise<void> {
  // O evento perdido pode ter sido uma reação: as linhas na tela perguntam de novo.
  if (motivo.tipo === "epoch" || (motivo.tipo === "stale" && motivo.topic === "dm.messageUpdated")) {
    useDmStore.setState({ complementos: {} });
  }
  if (motivo.tipo === "epoch") {
    void sincronizarConversas();
    void sincronizarPrefsDm();
    const ativa = useDmStore.getState().ativa;
    if (ativa !== null) {
      await api.dmActivate(ativa).catch(() => null);
      void recarregarDetalhe(ativa);
      void relerConversa(ativa);
    }
    for (const timer of temporizadoresDeDigitacao.values()) {
      window.clearTimeout(timer);
    }
    temporizadoresDeDigitacao.clear();
    useDmStore.setState({ digitando: {} });
  } else if (motivo.tipo === "stale" && motivo.topic.startsWith("dm.")) {
    if (
      motivo.topic === "dm.conversationChanged" ||
      motivo.topic === "dm.requested" ||
      motivo.topic === "dm.unreadChanged"
    ) {
      void sincronizarConversas();
    } else {
      const ativa = useDmStore.getState().ativa;
      if (ativa !== null) {
        void relerConversa(ativa);
      }
    }
  }
}
