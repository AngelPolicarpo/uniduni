/**
 * O sincronizador: enche o espelho das stores com o que o núcleo responde (§15.6), reage
 * aos eventos de §15.5 e injeta nas stores o canal de **escrita** (§15.4).
 *
 * Este é o único módulo que sabe que existe IPC-R **e** que existem stores. Os componentes
 * continuam lendo as stores como sempre leram; as stores continuam resolvendo
 * `criado[id] ?? espelho[id] + override`. A diferença é que o espelho agora vem do núcleo.
 *
 * Evento é **sinal para reconsultar** (§15.1 regra 5), com duas exceções. O desfecho do que se
 * escreveu (`message.accepted`/`message.failed`/`op.undone`, §11.6) casa a bolha pelo `clientRef`;
 * o conteúdo da linha aceita continua vindo de `query.messages`. E o que vem inteiro e muda a toda
 * hora — a ligação, as não lidas, a presença, quem digita — é aplicado como veio.
 */

import { api, cliente } from "../ipc/api";
import { assinarCicloDoNucleo, registrarResync, useSessao, type EstadoDaSessao } from "./sessao";
import {
  banido,
  bolhaDaFila,
  canal as adaptarCanal,
  cargo,
  categoria,
  comunidade,
  entradaDeAuditoria,
  identidade,
  ligacao,
  membroDeEntrada,
  mensagem as adaptarMensagem,
  threadsDaPagina,
  timeout as adaptarTimeout,
} from "./adaptadores";
import { avisosDoQueNaoValeu, type AcaoQueNaoValeu } from "./naoValeu";
import { explicarFalha } from "./recusas";
import { codigoDoErro, IpcCommandError } from "../ipc/frames";
import { numeroDaCor, numeroMaisProximo } from "../ipc/cores";
import { numeroDaCorLivre } from "../lib/cor";
import { useAvatarStore } from "../store/avatarStore";
import { assinarSons, notificarNaoLidasDeCanal } from "./sons";
import type {
  AuditItem,
  BanItem,
  CommunityListItem,
  ConnectionStatus,
  EvBlobProgress,
  EvConnectionChanged,
  EvDelivery,
  EvJoinFailed,
  EvMessageAccepted,
  EvMessageFailed,
  EvMessagesAppended,
  EvMessagesLate,
  EvMessagesReordered,
  EvMessageUpdated,
  EvOpUndone,
  EvPresenceChanged,
  EvTypingChanged,
  EvUnreadChanged,
  MessageDto,
  MessagesPage,
  OutboxItem,
  Pagina,
  PreferencesDto,
  TimeoutItem,
} from "../ipc/dto";
import { selectCategories, selectChannel, useCommunityStore } from "../store/communityStore";
import { useIdentityStore } from "../store/identityStore";
import { ateResponder } from "./ateResponder";
import { seguirDispositivos } from "./chamada";
import { configurarVoz, reentrarVozSePreciso } from "./vozDaSala";
import { THREAD_TEMPORARIA_PREFIXO, useMessageStore, type PaginaDoCanal } from "../store/messageStore";
import { useToastStore } from "../store/toastStore";
import { useDownloadStore } from "../store/downloadStore";
import { definirMeuTimeout } from "../store/meuTimeout";
import { juntarAoLido, useModerationStore } from "../store/moderationStore";
import { reenviarPreferencias, useSettingsStore, type RedeDoNucleo } from "../store/settingsStore";
import {
  esquecerHerancaDaContaNova,
  lerHerancaDaContaNova,
  podarContasAusentes,
  preferenciasDaMaquinaGuardadas,
} from "../store/persistenciaPorConta";
import { assinarDm, resyncDm, sincronizarConversas, sincronizarPrefsDm } from "./dm";
import { comExclusao, emConsulta } from "./consultas";
import { assinarDmVoz, voltarAChamadaDireta } from "./dmVoz";
import type { Category, Channel, Community, Member, Message, Role } from "../domain/types";

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** `query.identity` → quem sou eu, nas duas stores que o mostram. */
export async function sincronizarIdentidade(): Promise<void> {
  let d: Awaited<ReturnType<typeof api.identity>> | null = null;
  try {
    d = await api.identity();
  } catch (e) {
    // Só o núcleo dizendo que não há identidade a tira da tela. Um prazo vencido levava quem já a
    // tem ao “Crie sua identidade”.
    if (codigoDoErro(e) !== "E_NO_IDENTITY") return;
  }
  if (d === null) {
    useIdentityStore.getState().aplicarRemoto(null);
    useCommunityStore.getState().aplicarRemoto({ euId: "" });
    return;
  }
  const eu = identidade(d);
  useIdentityStore.getState().aplicarRemoto(eu);
  useCommunityStore.getState().aplicarRemoto({ euId: eu.id });
}

/**
 * §15.4 "Identidade e app" — a edição da tela vira `identity.update`/`identity.setPresence`.
 * Sem esta ponte a store guardava a mudança só na memória do renderer, e o
 * `sincronizarIdentidade` acima a apagava no primeiro resync.
 */
function configurarEscritaDeIdentidade(): void {
  useIdentityStore.getState().configurarEscrita({
    atualizar: async (patch) => {
      // §6.4.2 (emenda de 2026-12-08) — a cor livre leva a curada mais próxima no `u8`: é o
      // que um binário anterior desenha, e o fio não sabe levar a livre sozinha.
      // Limpar a livre é mandar a curada sozinha (§6.4.2 regra 2): sem curada no pedido, vai a atual.
      const curada =
        patch.avatarColor ?? (patch.avatarRgb === null ? useIdentityStore.getState().identity?.avatarColor : undefined);
      const avatarColor =
        typeof patch.avatarRgb === "string"
          ? numeroMaisProximo(patch.avatarRgb, "avatar")
          : curada === undefined
            ? null
            : numeroDaCor(curada);
      const r = await api.identityUpdate({
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(avatarColor !== null ? { avatarColor } : {}),
        ...(typeof patch.avatarRgb === "string" ? { avatarRgb: numeroDaCorLivre(patch.avatarRgb) } : {}),
        ...(patch.avatarImage !== undefined ? { avatarImage: patch.avatarImage } : {}),
      });
      // A foto nova tem id que só o núcleo calcula: relê a identidade, e semeia o cache com os
      // bytes que já estão aqui, para o avatar não pedir de volta o que acabou de mandar.
      if (typeof patch.avatarImage === "string") {
        const d = await api.identity().catch(() => null);
        if (d?.avatarImageId !== undefined) useAvatarStore.getState().guardar(d.avatarImageId, patch.avatarImage);
        if (d !== null) useIdentityStore.getState().aplicarRemoto(identidade(d));
      }
      return r;
    },
    // §5.4 tem cinco estados na tela e §15.4 aceita quatro no fio: `offline` é o que a
    // AUSÊNCIA de publicação produz (TTL de §17.6), não uma escolha publicável — recusá-lo
    // aqui é dizer isso, em vez de mandar um valor que o núcleo devolveria como
    // `E_VALIDATION`.
    definirPresenca: async (presence) => {
      if (presence === "offline") throw new Error("`offline` não é um status publicável (§17.6)");
      await useSessao.getState().definirPresenca(presence);
    },
  });
}

/** `query.communities` → rail. A lista chega na ordem de entrada, que é a do rail. */
export function sincronizarComunidades(): Promise<void> {
  return comExclusao("comunidades", lerComunidades);
}

async function lerComunidades(): Promise<void> {
  let lista = await api.communities().catch(() => null);
  if (lista === null) {
    await esperar(600);
    lista = await api.communities().catch(() => null);
  }
  if (lista === null) return;
  const store = useCommunityStore.getState();
  const communities: Record<string, Community> = { ...store.remote.communities };
  for (const c of lista) {
    // Preserva o que a estrutura e o detalhe já preencheram (`categoryIds`, a descrição),
    // senão trocar de tela esvaziaria a lista de canais até a próxima consulta — e a
    // descrição, que só `query.community` traz, sumiria a cada volta do rail.
    const anterior = communities[c.id];
    communities[c.id] = {
      ...comunidade(c),
      ...(anterior !== undefined
        ? {
            categoryIds: anterior.categoryIds,
            roleIds: anterior.roleIds,
            ...(anterior.founderId !== undefined ? { founderId: anterior.founderId } : {}),
            ...(anterior.description !== undefined ? { description: anterior.description } : {}),
            ...(anterior.createdAt !== undefined ? { createdAt: anterior.createdAt } : {}),
          }
        : {}),
    };
  }
  // **A lista é a lista inteira, e o que saiu dela sai do espelho.** O merge acima só
  // adicionava: uma comunidade esquecida (`community.forget`, U-17/B8) sumia do rail mas
  // deixava categorias, canais, cargos, roster e convites vivos em `remote`. Canal órfão
  // continuava resolvível — `comunidadeDoCanal` não lançava para ele —, então uma ação
  // sobre uma comunidade esquecida montava request em vez de falhar aqui, e a busca de
  // recentes ainda oferecia `#geral` de uma comunidade que o manifest já apagou.
  const vivas = new Set(lista.map((c) => c.id));
  const channels: Record<string, Channel> = {};
  for (const [id, ch] of Object.entries(store.remote.channels)) {
    if (vivas.has(ch.communityId)) channels[id] = ch;
  }
  const categories: Record<string, Category> = {};
  for (const [id, cat] of Object.entries(store.remote.categories)) {
    if (vivas.has(cat.communityId)) categories[id] = cat;
  }
  const membersByCommunity: Record<string, Member[]> = {};
  for (const [cid, membros] of Object.entries(store.remote.membersByCommunity)) {
    if (vivas.has(cid)) membersByCommunity[cid] = membros;
  }
  const vivasCommunities: Record<string, Community> = {};
  for (const [id, c] of Object.entries(communities)) {
    if (vivas.has(id)) vivasCommunities[id] = c;
  }
  store.aplicarRemoto({
    communities: vivasCommunities,
    categories,
    channels,
    // `roles` não é podado aqui: `Role` não carrega a comunidade, e a única pista seria
    // `roleIds` da comunidade — que nesta consulta pode estar vazio (o boot responde isto
    // ANTES de `query.roles`). Cargo órfão não é alcançável: só se chega a ele pelo
    // `roleIds` de uma comunidade viva, e `sincronizarComunidade` o reescreve inteiro.
    membersByCommunity,
    invites: store.remote.invites.filter((i) => vivas.has(i.communityId)),
    order: lista.map((c) => c.id),
  });
  // O rail mostra as comunidades das quais se participa; com dado real, participar É estar
  // na resposta de `query.communities`. A ativa segue a mesma régua: excluída do rail
  // (`community.forget`, U-17/B8), ela não pode continuar ativa — o registro velho no
  // espelho ainda existiria e o shell desenharia uma comunidade que o manifest já apagou.
  useCommunityStore.setState((s) => ({
    joinedCommunityIds: lista.map((c) => c.id),
    activeCommunityId: lista.some((c) => c.id === s.activeCommunityId)
      ? s.activeCommunityId
      : lista[0]?.id ?? null,
    // Os mapas locais são por comunidade e guardam id de canal: sem esta poda, "recentes"
    // continuava oferecendo `#geral` de uma comunidade esquecida, e clicar nele montava
    // request em vez de falhar aqui.
    //
    // A poda é POR COMUNIDADE, não por canal vivo: no boot esta consulta responde antes de
    // `query.structure`, e `remote.channels` ainda está vazio — filtrar por canal
    // conhecido apagaria o canal ativo que o `persist` acabou de restaurar.
    recentChannelIds: somenteDe(s.recentChannelIds, vivas),
    activeChannelByCommunity: somenteDe(s.activeChannelByCommunity, vivas),
    collapsedCategoryIds: somenteDe(s.collapsedCategoryIds, vivas),
  }));
  for (const c of lista) if (naoLidasDefasadas(c)) void sincronizarComunidade(c.id);
}

/**
 * O traço e o badge do rail contam canal a canal (§8, 1.1: o silenciado fica fora do traço e
 * dentro do badge), e a estrutura só era lida na comunidade aberta. A comunidade que não se
 * tinha visitado nesta sessão, ou da qual se tinha saído, não acusava mensagem nem menção.
 * A lista traz o total de cada uma: quando ele não bate com o espelho, a estrutura é relida.
 */
function naoLidasDefasadas(c: CommunityListItem): boolean {
  // Uma leitura já a caminho responde por si; pedir outra só dobraria a consulta.
  if (emConsulta(`com:${c.id}`) !== undefined) return false;
  let count = 0;
  let mentions = 0;
  let temVoz = false;
  for (const ch of Object.values(useCommunityStore.getState().remote.channels)) {
    if (ch.communityId !== c.id) continue;
    if (ch.type === "voice") temVoz = true;
    count += ch.unreadCount;
    mentions += ch.pendingMentions;
  }
  // As chamadas das salas precisam tocar mesmo sem abrir a conversa nesta sessão.
  return (!!c.room && !temVoz && !c.removedReason && !c.endedAt) || count !== c.unread.count || mentions !== c.unread.mentions;
}

/** As entradas cuja chave é uma comunidade que ainda existe. */
function somenteDe<T>(mapa: Record<string, T>, comunidades: ReadonlySet<string>): Record<string, T> {
  return Object.fromEntries(Object.entries(mapa).filter(([cid]) => comunidades.has(cid)));
}

/** `query.structure` + `query.community` + `query.roles` → categorias, canais e cargos. */
export async function sincronizarComunidade(communityId: string): Promise<void> {
  await comExclusao(`com:${communityId}`, async () => {
    const [estrutura, detalhe, cargos] = await Promise.all([
      api.structure(communityId).catch(() => null),
      api.community(communityId).catch(() => null),
      api.roles(communityId).catch(() => null),
    ]);
    // **Cada consulta responde por si.** O `return` que havia aqui quando `estrutura` falhava
    // jogava fora `detalhe` e `cargos` que tinham respondido — e é no pós-crash, com o
    // núcleo ocupado e timeout provável, que cargos e permissões demoram mais a convergir.
    // Cargo atrasado é gate de UI errado na tela. Mesmo desenho de `sincronizarModeracao`.
    if (estrutura === null && detalhe === null && cargos === null) return;
    const store = useCommunityStore.getState();

    let categories: Record<string, Category> = { ...store.remote.categories };
    let channels: Record<string, Channel> = { ...store.remote.channels };
    if (estrutura !== null) {
      const catVivas = new Set(estrutura.categories.map((c) => c.id));
      const chVivos = new Set(estrutura.categories.flatMap((c) => c.channels.map((ch) => ch.id)));

      // Poda canais e categorias excluídos desta comunidade (§15.6 / H1)
      categories = Object.fromEntries(
        Object.entries(categories).filter(([id, cat]) => cat.communityId !== communityId || catVivas.has(id)),
      );
      channels = Object.fromEntries(
        Object.entries(channels).filter(([id, ch]) => ch.communityId !== communityId || chVivos.has(id)),
      );

      for (const cat of estrutura.categories) {
        categories[cat.id] = categoria(communityId, cat);
        for (const ch of cat.channels) channels[ch.id] = adaptarCanal(communityId, cat.id, ch);
      }
    }

    const anterior = store.remote.communities[communityId];
    let roles: Record<string, Role> = { ...store.remote.roles };
    const lista = cargos?.roles ?? [];
    if (cargos !== null) {
      if (anterior !== undefined) {
        const rolesVivos = new Set(lista.map((r) => r.id));
        for (const id of anterior.roleIds) {
          if (!rolesVivos.has(id)) delete roles[id];
        }
      }
      // `rank` é índice fracionário e não vira inteiro; a ordem do array (rank DESC) É a
      // hierarquia, então a posição do mock é o ordinal invertido.
      lista.forEach((r, i) => {
        roles[r.id] = cargo(r, lista.length - i);
      });
    }

    const communities = { ...store.remote.communities };
    if (anterior !== undefined) {
      const atualizada: Community = {
        ...anterior,
        ...(estrutura !== null ? { categoryIds: estrutura.categories.map((c) => c.id) } : {}),
        ...(cargos !== null ? { roleIds: lista.map((r) => r.id) } : {}),
        ...(detalhe !== null ? { founderId: detalhe.founder.key } : {}),
        // Campo ausente não sobrescreve: era assim que `memberCount` virava `undefined` e o
        // encerrar pedia "Confirme mais uma vez: undefined pessoas perdem" (B15).
        ...(typeof detalhe?.memberCount === "number" ? { memberCount: detalhe.memberCount } : {}),
        ...(typeof detalhe?.createdAt === "number" ? { createdAt: new Date(detalhe.createdAt).toISOString() } : {}),
      };
      // §6.2 — a descrição é opcional, e apagá-la é escrever vazio: ausente no detalhe é
      // "não há", não "não sei".
      if (detalhe !== null) {
        if (detalhe.description !== undefined) atualizada.description = detalhe.description;
        else delete atualizada.description;
      }
      communities[communityId] = atualizada;
    }
    store.aplicarRemoto({ categories, channels, roles, communities });

    // Sem canal ativo que exista, vale o primeiro de texto: o que estava aberto foi excluído,
    // ou esta é a primeira visita. No segundo caso a tela já desenhava esse canal por conta
    // própria (`useActiveChannel`), mas quem lê as mensagens espera o canal registrado — e o
    // esqueleto ficava no lugar delas até alguém clicar num canal.
    if (estrutura !== null) {
      const agora = useCommunityStore.getState();
      const canalAtivo = agora.activeChannelByCommunity[communityId];
      const primeiraVisita = canalAtivo === undefined && agora.activeCommunityId === communityId;
      if (primeiraVisita || (canalAtivo !== undefined && !channels[canalAtivo])) {
        let primeiroTexto: string | undefined;
        for (const cat of estrutura.categories) {
          const ch = cat.channels.find((c) => channels[c.id]?.type === "text");
          if (ch) {
            primeiroTexto = ch.id;
            break;
          }
        }
        if (primeiroTexto) {
          store.setActiveChannel(communityId, primeiroTexto);
        }
      }
    }
  });
}

/** Lote de `query.members` — o teto da consulta é 100 (§15.6). */
const LOTE_MEMBROS = 100;
/**
 * Teto de segurança do laço de páginas: §8, 1.3 não pagina o painel de membros, então o
 * roster é lido inteiro. Isto não é uma política de produto — é a garantia de que uma
 * resposta com cursor patológico não roda para sempre.
 */
const MAX_PAGINAS_MEMBROS = 200;

/**
 * `query.members` → roster. Os grupos vêm por cargo; cada membro carrega TODOS os cargos
 * ativos dele (§15.6, emenda de 2026-09-06) — é essa lista que decide permissão efetiva
 * (§9.2) e hierarquia (§9.3) na tela.
 *
 * O roster é lido ATÉ O FIM, seguindo `nextCursor`. §8, 1.3 não pagina o painel de membros,
 * e uma leitura truncada não era só uma lista curta: quem ficasse de fora aparecia com
 * `roleIds` vazio para os seletores, e a tela deixava de oferecer ação que a pessoa tem.
 */
export function sincronizarMembros(communityId: string): Promise<void> {
  return comExclusao(`mem:${communityId}`, () => lerMembros(communityId));
}

async function lerMembros(communityId: string): Promise<void> {
  const membros: Member[] = [];
  let cursor: string | undefined;
  for (let pagina = 0; pagina < MAX_PAGINAS_MEMBROS; pagina++) {
    const resposta = await api
      .members({ communityId, limit: LOTE_MEMBROS, ...(cursor !== undefined ? { cursor } : {}) })
      .catch(() => null);
    // Falha no meio do roster não substitui o espelho por meia lista.
    if (resposta === null) return;
    for (const g of resposta.groups) {
      for (const m of g.members) membros.push(membroDeEntrada(communityId, m));
    }
    if (resposta.nextCursor === undefined) break;
    cursor = resposta.nextCursor;
  }
  const store = useCommunityStore.getState();
  store.aplicarRemoto({
    membersByCommunity: { ...store.remote.membersByCommunity, [communityId]: membros },
  });
}

/** `query.invites` → convites da comunidade. */
export function sincronizarConvites(communityId: string): Promise<void> {
  return comExclusao(`conv:${communityId}`, () => lerConvites(communityId));
}

async function lerConvites(communityId: string): Promise<void> {
  const r = await api.invites(communityId).catch(() => null);
  if (r === null) return;
  const store = useCommunityStore.getState();
  const outras = store.remote.invites.filter((i) => i.communityId !== communityId);
  store.aplicarRemoto({
    invites: [
      ...outras,
      ...r.items.map((i) => ({
        // §15.6 só entrega o código a quem o criou NESTA instalação (delta U-04), e diz
        // isso em `codeAvailable`. O `?? i.invitePublicKey` que estava aqui apagava a
        // distinção: a chave pública de 64 hex ia para o campo do código e a tela a
        // mostrava como se fosse um. Ausente é ausente — quem desenha decide o que dizer.
        ...(i.codeAvailable && i.code !== undefined ? { code: i.code } : {}),
        invitePublicKey: i.invitePublicKey,
        communityId,
        createdById: i.createdBy.key,
        createdAt: new Date(i.createdAt).toISOString(),
        ...(i.expiresAt !== undefined ? { expiresAt: new Date(i.expiresAt).toISOString() } : {}),
        ...(i.maxUses !== undefined ? { maxUses: i.maxUses } : {}),
        uses: i.uses,
        revoked: i.revokedAt !== undefined,
      })),
    ],
  });
}

/**
 * Banidos e timeouts são lidos ATÉ O FIM, como o roster: o núcleo devolve 25 por página, e do 26º
 * banimento em diante a pessoa não aparecia na lista nem havia como revogar.
 */
async function lerAteOFim<T>(ler: (cursor?: string) => Promise<Pagina<T>>): Promise<Pagina<T>> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let pagina = 0; pagina < MAX_PAGINAS_MEMBROS; pagina++) {
    const resposta = await ler(cursor);
    items.push(...resposta.items);
    cursor = resposta.nextCursor;
    if (cursor === undefined) break;
  }
  return { items, hasMore: false };
}

/** Lote do log de auditoria — §14 pede 25 por vez, e "Carregar mais" busca o seguinte. */
const LOTE_AUDITORIA = 25;

/**
 * Leituras de moderação de §15.6 — `query.auditLog`/`query.bans`/`query.timeouts`.
 *
 * A permissão NÃO é a mesma nas três (emenda de 2026-09-06): `query.auditLog` exige
 * `view_audit_log`; `query.bans` aceita `view_audit_log` ou `ban_members`; `query.timeouts`
 * aceita `view_audit_log` ou `timeout_members`. Por isso a recusa é registrada POR consulta:
 * tratar as três como uma só apagava a lista que tinha respondido — quem só tem
 * `ban_members` recebia recusa em duas, e o espelho jogava fora os bans que vieram.
 *
 * `E_PERMISSION_DENIED` é ESTADO aqui (a tela diz "sem permissão"), não silêncio que
 * fingiria que nada aconteceu.
 */
export async function sincronizarModeracao(communityId: string): Promise<void> {
  await comExclusao(`mod:${communityId}`, async () => {
    const [log, bans, timeouts] = await Promise.all([
      api.auditLog({ communityId, limit: LOTE_AUDITORIA }).catch((e) => e as Pagina<AuditItem> | Error),
      lerAteOFim((cursor) => api.bans({ communityId, ...(cursor !== undefined ? { cursor } : {}) })).catch((e) => e as Pagina<BanItem> | Error),
      lerAteOFim((cursor) => api.timeouts({ communityId, ...(cursor !== undefined ? { cursor } : {}) })).catch((e) => e as Pagina<TimeoutItem> | Error),
    ]);
    const negada = (r: unknown): boolean =>
      r instanceof Error && codigoDoErro(r) === "E_PERMISSION_DENIED";
    const negadas = {
      auditLog: negada(log),
      bans: negada(bans),
      timeouts: negada(timeouts),
    };
    const store = useModerationStore.getState();
    /** Recusa por permissão zera a lista dela; falha de outra natureza preserva o espelho. */
    function resolver<T, R>(
      r: Pagina<T> | Error,
      foiNegada: boolean,
      anterior: R[],
      adaptar: (p: Pagina<T>) => R[],
    ): R[] {
      if (foiNegada) return [];
      if (r instanceof Error) return anterior;
      return adaptar(r);
    }
    // O espelho é um só para todas as comunidades: o que é de outra não se junta ao desta.
    const daqui = store.auditLog.filter((e) => e.communityId === communityId);
    const lido = { itens: daqui, cursor: daqui.length > 0 ? store.auditCursor : null };
    const trecho =
      log instanceof Error
        ? lido
        : juntarAoLido(
            { itens: log.items.map((item) => entradaDeAuditoria(item, communityId)), cursor: log.nextCursor ?? null },
            lido,
          );
    store.aplicarRemoto({
      negadas,
      // O flag antigo continua significando o que sempre significou: NENHUMA das três
      // respondeu, e a tela inteira é "sem permissão".
      semPermissao: negadas.auditLog && negadas.bans && negadas.timeouts,
      auditLog: negadas.auditLog ? [] : trecho.itens,
      auditCursor: negadas.auditLog ? null : trecho.cursor,
      bans: resolver(bans, negadas.bans, store.bans, (p) =>
        p.items.map((item) => banido(item, communityId)),
      ),
      timeouts: resolver(timeouts, negadas.timeouts, store.timeouts, (p) =>
        p.items.map((item) => adaptarTimeout(item, communityId)).filter((t) => t !== null),
      ),
    });
  });
}

/**
 * Página seguinte do log de auditoria (§14 — "Carregar mais" paga o lote na FONTE).
 * Devolve `false` quando não havia mais nada a buscar ou a consulta falhou; a tela usa isso
 * para não deixar o botão prometendo uma página que nunca chega.
 */
export async function carregarMaisAuditoria(communityId: string): Promise<boolean> {
  const cursor = useModerationStore.getState().auditCursor;
  if (cursor === null) return false;
  const pagina = await api
    .auditLog({ communityId, cursor, limit: LOTE_AUDITORIA })
    .catch(() => null);
  if (pagina === null) return false;
  // A lista recomeçou, ou passou a ser a de outra comunidade: esta página não a continua.
  if (useModerationStore.getState().auditCursor !== cursor) return true;
  useModerationStore
    .getState()
    .anexarAuditoria(
      pagina.items.map((item) => entradaDeAuditoria(item, communityId)),
      pagina.nextCursor ?? null,
    );
  return true;
}

/**
 * Não-lidas por thread de um canal (§9, 2.2) — `query.thread.unread` responde só as
 * com contador acima de zero; ausência no mapa É "lida". Roda ao abrir o canal e quando a
 * contagem de uma thread muda.
 *
 * O resultado é guardado SOB O CANAL consultado. Sem isso, duas sincronizações
 * concorrentes (troca de canal com a resposta da anterior chegando por último)
 * deixavam o mapa do canal errado na tela e os badges do canal aberto sumiam.
 */
export async function sincronizarThreadsNaoLidas(communityId: string, channelId: string): Promise<void> {
  const pagina = await api.threadUnread({ communityId, channelId }).catch(() => null);
  if (pagina === null) return;
  const porThread: Record<string, number> = {};
  for (const item of pagina.items) porThread[item.threadId] = item.unreadCount;
  useMessageStore.getState().aplicarNaoLidasDeThreads(channelId, porThread);
}

/**
 * §6.15 — quem sabe que o canal está aberto e no fim é a tela: é ela que diz ao núcleo que se leu.
 * A contagem dele volta por `unread.changed`.
 */
export function marcarCanalLido(communityId: string, channelId: string): void {
  useCommunityStore.getState().markChannelRead(channelId);
  void api.channelMarkRead({ communityId, channelId }).catch(() => {});
}

/**
 * "Marcar como lida" no menu do ícone do rail (§8 1.1, emenda de 2026-12-11): o mesmo
 * `channel.markRead` em cada canal com não-lida ou menção. Silenciado entra — a menção dele
 * conta no badge do rail, e marcar a comunidade como lida tem de apagá-lo.
 */
export function marcarComunidadeLida(communityId: string): void {
  const state = useCommunityStore.getState();
  for (const category of selectCategories(state, communityId)) {
    for (const channelId of category.channelIds) {
      const channel = selectChannel(state, channelId);
      if (channel && (channel.unreadCount > 0 || channel.pendingMentions > 0))
        marcarCanalLido(communityId, channelId);
    }
  }
}

/** Tamanho da página de `query.messages` (§23.3). */
const PAGINA_DO_CANAL = 50;
/** Quantas páginas se releem de uma vez quando a ordem mudou lá atrás. Além disto a tela recomeça do fim. */
const PAGINAS_RELIDAS = 40;

/**
 * Os canais com algo a ler, e a partir de que posição o que a store guarda deles pode ter mudado:
 * `Infinity` quando só chegou coisa nova no fim.
 */
const aReler = new Map<string, number>();

function pedirReleitura(channelId: string, desde: number): void {
  aReler.set(channelId, Math.min(desde, aReler.get(channelId) ?? Infinity));
}

/** O que a store guarda do canal pode não ser o que o núcleo tem agora. */
export function canalDesatualizado(channelId: string): boolean {
  return aReler.has(channelId) || emConsulta(`msg:${channelId}`) !== undefined;
}

function estaNaTela(communityId: string, channelId: string): boolean {
  const { activeCommunityId, activeChannelByCommunity } = useCommunityStore.getState();
  return activeCommunityId === communityId && activeChannelByCommunity[communityId] === channelId;
}

/** Menos que o tempo que o núcleo leva para contar as não lidas: o divisor conta com a ordem já relida. */
const FORA_DA_TELA_MS = 200;
const foraDaTela = new Map<string, string>();

/**
 * Algo mudou num canal, de `desde` em diante. O que está na tela é relido na hora. Os outros que já se
 * abriram esperam um instante, para uma rajada virar uma leitura só; os que nunca se abriram são lidos
 * ao abrir.
 */
function canalMudou(communityId: string, channelId: string, desde = Infinity): Promise<void> {
  if (estaNaTela(communityId, channelId)) return sincronizarMensagens(communityId, channelId, desde);
  if (useMessageStore.getState().remoteMessages[channelId] === undefined) return Promise.resolve();
  pedirReleitura(channelId, desde);
  foraDaTela.set(channelId, communityId);
  if (foraDaTela.size === 1) {
    setTimeout(() => {
      const canais = [...foraDaTela];
      foraDaTela.clear();
      for (const [canal, dela] of canais) if (aReler.has(canal)) void sincronizarMensagens(dela, canal);
    }, FORA_DA_TELA_MS);
  }
  return Promise.resolve();
}

const lerPagina = (communityId: string, channelId: string, cursor?: string): Promise<MessagesPage | null> =>
  api
    .messages({
      communityId,
      channelId,
      limit: PAGINA_DO_CANAL,
      direction: "before",
      ...(cursor !== undefined ? { cursor } : {}),
    })
    .catch(() => null);

/** A primeira mensagem do trecho que a tela mostra. */
function inicioDoTrecho(channelId: string): number {
  const { remoteMessages, paginaPorCanal } = useMessageStore.getState();
  const pagina = paginaPorCanal[channelId];
  const desde = pagina?.estado === "ok" ? (pagina.desde ?? 0) : 0;
  return remoteMessages[channelId]?.find((m) => m.seq !== undefined && m.seq >= desde)?.seq ?? Infinity;
}

interface Releitura {
  mensagens: MessageDto[];
  /** Onde começa a página mais nova. */
  inicioDaNova: number | undefined;
  /** A página mais antiga que se leu: o histórico continua a partir dela. */
  ultima: MessagesPage;
}

/**
 * A página mais nova e, se a mudança foi antes dela, as anteriores até cobrir o que mudou e está na
 * tela. Fora da tela basta a mais nova.
 */
async function relerPaginas(communityId: string, channelId: string, desde: number): Promise<Releitura | null> {
  let ultima = await lerPagina(communityId, channelId);
  if (ultima === null) {
    await esperar(600);
    ultima = await lerPagina(communityId, channelId);
  }
  if (ultima === null) return null;
  let { messages: mensagens } = ultima;
  const inicioDaNova = mensagens[0]?.seq;
  for (let lidas = 1; lidas < PAGINAS_RELIDAS; lidas += 1) {
    const [primeira] = mensagens;
    if (primeira === undefined || !ultima.hasMore || ultima.nextCursor === undefined) break;
    if (primeira.seq <= Math.max(desde, inicioDoTrecho(channelId)) || !estaNaTela(communityId, channelId)) break;
    const anterior = await lerPagina(communityId, channelId, ultima.nextCursor);
    if (anterior === null) return null;
    // A ordem pode mudar de novo entre uma página e outra.
    const ja = new Set(mensagens.map((m) => m.id));
    mensagens = [...anterior.messages.filter((m) => !ja.has(m.id)), ...mensagens];
    ultima = anterior;
  }
  return { mensagens, inicioDaNova, ultima };
}

/**
 * `query.messages` → o canal: a página MAIS NOVA, relida a cada evento.
 *
 * As páginas anteriores que a pessoa já carregou rolando para cima (§9 2.1, "infinite scroll")
 * ficam. `desde` diz a partir de que posição o que está guardado pode ter mudado — entrou uma
 * mensagem antes de outras, ou um banimento escondeu as de alguém (§18.2) —, e dali em diante tudo é
 * relido.
 *
 * Quando chega mais que uma página de uma vez, a nova não encosta no trecho guardado. No canal da tela
 * os dois ficam na store, e ela mostra um só (`trechoDaTela`): o novo espera em `adiante` até a pessoa
 * estar no fim, para não tirar o trecho de quem lê mais acima. Fora da tela fica só o novo.
 */
export async function sincronizarMensagens(communityId: string, channelId: string, desde = Infinity): Promise<void> {
  // Uma sala de voz não tem mensagens.
  if (useCommunityStore.getState().remote.channels[channelId]?.type === "voice") return;
  pedirReleitura(channelId, desde);
  await comExclusao(`msg:${channelId}`, async () => {
    const mudouDesde = aReler.get(channelId) ?? Infinity;
    aReler.delete(channelId);
    const relida = await relerPaginas(communityId, channelId, mudouDesde);
    if (relida === null) {
      pedirReleitura(channelId, mudouDesde);
      // §9 2.1 — sem página nenhuma, a lista diz que falhou e oferece de novo. Com uma na tela, a
      // releitura que falhou não apaga o que já se lê.
      const s = useMessageStore.getState();
      if (s.remoteMessages[channelId] === undefined) s.marcarPagina(channelId, { estado: "erro" });
      return;
    }
    juntarReleitura(communityId, channelId, mudouDesde, relida);
  });
}

/** Põe na store o que se releu, com o que ainda vale do que ela guardava. */
function juntarReleitura(communityId: string, channelId: string, mudouDesde: number, relida: Releitura): void {
  const store = useMessageStore.getState();
  const { euId } = useCommunityStore.getState().remote;
  const pagina = store.paginaPorCanal[channelId];
  const atual = pagina?.estado === "ok" ? pagina : undefined;
  const novas = relida.mensagens.map((m) => adaptarMensagem(m, communityId, euId));
  const inicio = novas[0]?.seq ?? Infinity;
  const inicioDaPaginaNova = relida.inicioDaNova;
  const daRelida: PaginaDoCanal = {
    estado: "ok",
    temMais: relida.ultima.hasMore,
    cursorAnterior: relida.ultima.nextCursor,
    inicioDaPaginaNova,
  };

  const guardadas = (store.remoteMessages[channelId] ?? []).filter((m) => (m.seq ?? -1) >= (atual?.desde ?? 0));
  const ids = new Set(novas.map((m) => m.id));
  // O que vem antes do que se releu continua valendo, se a mudança não foi lá.
  let anteriores =
    atual !== undefined && relida.ultima.hasMore && inicio <= mudouDesde
      ? guardadas.filter((m) => m.seq! < inicio && !ids.has(m.id))
      : [];
  let marca: PaginaDoCanal = daRelida;
  if (atual !== undefined && anteriores.length > 0) {
    // A tela já mostrava um trecho com um vão adiante, e a mudança foi depois dele.
    const vaoVale = atual.ate !== undefined && atual.ate <= mudouDesde;
    const seguidas = atual.ate === undefined || vaoVale ? guardadas : guardadas.filter((m) => m.seq! < atual.ate!);
    if (seguidas.some((m) => m.seq! >= inicio)) {
      // Com páginas anteriores na tela, o histórico continua a partir delas, e não desta.
      marca = { ...atual, inicioDaPaginaNova, ...(vaoVale ? {} : { ate: undefined, adiante: undefined }) };
    } else if (estaNaTela(communityId, channelId)) {
      marca = { ...atual, inicioDaPaginaNova, ate: vaoVale ? atual.ate : inicio, adiante: { ...daRelida, desde: inicio } };
      // As respostas que ficaram no vão também faltam no painel da thread aberta.
      void relerThreads(communityId, (t) => t.root?.channelId === channelId);
    } else {
      anteriores = [];
    }
  }
  store.marcarPagina(channelId, marca);
  store.aplicarRemoto({
    remoteMessages: { ...store.remoteMessages, [channelId]: [...anteriores, ...novas] },
    remoteThreads: { ...store.remoteThreads, ...threadsDaPagina(relida.mensagens, store.remoteThreads) },
  });
  if (mudouDesde !== Infinity) void relerThreads(communityId, (t) => t.root?.channelId === channelId);
  // A thread que se abriu aqui ganhou o nome de verdade (§8.x R-24).
  for (const t of Object.values(store.createdThreads)) {
    if (!t.id.startsWith(THREAD_TEMPORARIA_PREFIXO)) continue;
    const raiz = novas.find((m) => m.id === t.rootMessageId);
    if (raiz?.threadId !== undefined) store.assentarThreadReal(raiz.id, raiz.threadId);
  }
}

/**
 * §9 2.1 — "rolar histórico pra cima (infinite scroll)": a página anterior ao trecho mais
 * antigo na tela. Chave própria de exclusão: a releitura da página nova não a engole, e as
 * duas mesclam sobre o estado que encontram ao chegar.
 */
export async function carregarMensagensAnteriores(communityId: string, channelId: string): Promise<void> {
  const inicio = useMessageStore.getState().paginaPorCanal[channelId];
  if (inicio?.estado !== "ok" || !inicio.temMais || inicio.anteriores === "carregando") return;
  await comExclusao(`ant:${channelId}`, async () => {
    const antes = useMessageStore.getState().paginaPorCanal[channelId];
    if (antes?.estado !== "ok" || !antes.temMais) return;
    useMessageStore.getState().marcarPagina(channelId, { ...antes, anteriores: "carregando" });
    const pagina = await lerPagina(communityId, channelId, antes.cursorAnterior);
    const store = useMessageStore.getState();
    const agora = store.paginaPorCanal[channelId];
    // A tela passou a outro trecho enquanto esta página vinha: ela é a continuação do que saiu.
    if (agora?.estado !== "ok" || agora.cursorAnterior !== antes.cursorAnterior) return;
    if (pagina === null) {
      store.marcarPagina(channelId, { ...agora, anteriores: "falhou" });
      return;
    }
    const eu = useCommunityStore.getState().remote.euId;
    const atuais = store.remoteMessages[channelId] ?? [];
    const presentes = new Set(atuais.map((m) => m.id));
    const antigas = pagina.messages.map((m) => adaptarMensagem(m, communityId, eu));
    // Em ordem de `seq`: a página pode cair entre dois trechos que a store guarda.
    const juntas = [...antigas.filter((m) => !presentes.has(m.id)), ...atuais].sort(
      (a, b) => (a.seq ?? 0) - (b.seq ?? 0),
    );
    store.aplicarRemoto({
      remoteMessages: { ...store.remoteMessages, [channelId]: juntas },
      remoteThreads: { ...store.remoteThreads, ...threadsDaPagina(pagina.messages, store.remoteThreads) },
    });
    store.marcarPagina(channelId, {
      ...agora,
      anteriores: undefined,
      temMais: pagina.hasMore,
      cursorAnterior: pagina.nextCursor,
      desde: agora.desde === undefined ? undefined : (antigas[0]?.seq ?? agora.desde),
    });
  });
}

/**
 * `message.updated` de uma mensagem do trecho antigo: a releitura da página nova não a
 * alcança, então ela é relida sozinha (`query.message`) e trocada no lugar.
 */
async function relerMensagemAntiga(communityId: string, channelId: string, messageId: string): Promise<void> {
  const s = useMessageStore.getState();
  const pagina = s.paginaPorCanal[channelId];
  const naTela = s.remoteMessages[channelId]?.find((m) => m.id === messageId);
  if (naTela?.seq === undefined || pagina?.estado !== "ok" || pagina.inicioDaPaginaNova === undefined) return;
  if (naTela.seq >= pagina.inicioDaPaginaNova) return;
  const dto = await api.message({ communityId, messageId }).catch(() => null);
  if (dto === null) return;
  const nova = adaptarMensagem(dto, communityId, useCommunityStore.getState().remote.euId);
  const store = useMessageStore.getState();
  const lista = store.remoteMessages[channelId];
  if (lista === undefined) return;
  store.aplicarRemoto({
    remoteMessages: { ...store.remoteMessages, [channelId]: lista.map((m) => (m.id === messageId ? nova : m)) },
    remoteThreads: { ...store.remoteThreads, ...threadsDaPagina([dto], store.remoteThreads) },
  });
}

/** `query.thread` → a leitura que o painel mescla com a página do canal (§15.6), até a última resposta. */
function lerThread(communityId: string, threadId: string): Promise<void> {
  return comExclusao(`thr:${threadId}`, async () => {
    const respostas: MessageDto[] = [];
    let cursor: string | undefined;
    for (let lidas = 1; ; lidas += 1) {
      const dto = await api.thread({ communityId, threadId, ...(cursor !== undefined ? { cursor } : {}) }).catch(() => null);
      if (dto === null) return;
      respostas.push(...dto.replies);
      cursor = dto.nextCursor;
      if (cursor !== undefined && lidas < PAGINAS_RELIDAS) continue;
      const eu = useCommunityStore.getState().remote.euId;
      useMessageStore.getState().aplicarThreadRemota(threadId, {
        root: adaptarMensagem(dto.root, communityId, eu),
        respostas: respostas.map((m) => adaptarMensagem(m, communityId, eu)),
        total: dto.replyCount,
      });
      return;
    }
  });
}

/** Relê as threads que já se abriram e que `vale` aceita. */
async function relerThreads(communityId: string, vale: (thread: { root?: Message; respostas: Message[] }) => boolean): Promise<void> {
  const abertas = Object.entries(useMessageStore.getState().threadLeituras).filter(([, leitura]) => vale(leitura));
  await Promise.all(abertas.map(([threadId]) => lerThread(communityId, threadId)));
}

/** As que estão sendo relidas: o aceite do que se fez com uma mensagem espera a leitura que o mostra. */
const relendo = new Map<string, Promise<void>>();

/** `message.updated`: relê a mensagem em cada lugar da tela em que ela está. */
function relerMensagem({ communityId, channelId, messageId }: EvMessageUpdated): void {
  const leitura = canalMudou(communityId, channelId)
    .then(() =>
      Promise.all([
        relerMensagemAntiga(communityId, channelId, messageId),
        relerThreads(communityId, (t) => t.root?.id === messageId || t.respostas.some((m) => m.id === messageId)),
      ]),
    )
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      if (relendo.get(messageId) === leitura) relendo.delete(messageId);
    });
  relendo.set(messageId, leitura);
}

/**
 * O que a store guarda dos canais desta comunidade pode estar errado em qualquer ponto. É o caso do
 * banimento e da revogação, que escondem e devolvem as mensagens de alguém sem dizer quais (§18.2), e
 * de quando se perderam eventos.
 */
export function relerMensagensDaComunidade(communityId: string): void {
  const { activeCommunityId, activeChannelByCommunity, remote } = useCommunityStore.getState();
  const daqui = (id: string): boolean => remote.channels[id]?.communityId === communityId;
  const lidos = new Set(Object.keys(useMessageStore.getState().remoteMessages).filter(daqui));
  const aberto = activeCommunityId === communityId ? activeChannelByCommunity[communityId] : undefined;
  // O da tela pode ainda não ter vindo nenhuma vez.
  if (aberto !== undefined) lidos.add(aberto);
  for (const id of lidos) void canalMudou(communityId, id, 0);
  void relerThreads(communityId, (t) => t.root !== undefined && daqui(t.root.channelId));
}

/**
 * `query.outbox` → a fila redesenhada (F-16). Só viram bolhas os itens desta
 * instalação com `clientRef` e preview de conteúdo; o resto da fila (edições,
 * reações, de outras janelas) não é linha de canal.
 */
export async function sincronizarFila(communityId: string): Promise<void> {
  await comExclusao(`fila:${communityId}`, async () => {
    const dto = await api.outbox(communityId).catch(() => null);
    if (dto === null) return;
    const store = useMessageStore.getState();
    const canais = new Set(
      Object.values(useCommunityStore.getState().remote.channels)
        .filter((c) => c.communityId === communityId)
        .map((c) => c.id),
    );
    store.aplicarFila(dto.items.map(bolhaDaFila).filter((b) => b !== null), canais);
    // §11.6 — a fila também é o desfecho de quem perdeu o evento. Ver `reconciliarPelaFila`: o que
    // está nela espera, ou foi recusado com o motivo; e a AUSÊNCIA é aceite, porque só sai dela o
    // que foi gravado.
    const vivas = new Set<string>();
    const recusadas: Array<{ ref: string; motivo: string }> = [];
    for (const item of dto.items) {
      if (item.clientRef === undefined) continue;
      if (item.state === "failed") recusadas.push({ ref: item.clientRef, motivo: item.lastError ?? "E_INTERNAL" });
      else vivas.add(item.clientRef);
    }
    for (const { ref } of recusadas) contarRecusa(ref);
    store.reconciliarPelaFila({ vivas, recusadas, canais });
    tirarRecusasSemLinha(communityId, dto.items, canais);
  });
}

/** As recusas de que a pessoa já soube: a fila as traz até o núcleo receber que podem sair dela. */
const contadas = new Set<string>();

/** Quem desfaz o que a tela mostrava já diz por quê (`marcarFalha`). */
function contarRecusa(ref: string): void {
  if (useMessageStore.getState().undoPorRef[ref] !== undefined) contadas.add(ref);
}

/**
 * A mensagem recusada fica na linha dela, com "Tentar de novo" e "Descartar". Uma edição ou uma reação
 * não tem linha onde ficar, nem a mensagem de um canal que não existe mais: a pessoa é avisada uma vez,
 * e o item sai da fila.
 */
function tirarRecusasSemLinha(communityId: string, itens: readonly OutboxItem[], canais: ReadonlySet<string>): void {
  for (const item of itens) {
    if (item.state !== "failed") continue;
    const code = item.lastError ?? "E_INTERNAL";
    const ref = item.clientRef ?? item.opId;
    if (bolhaDaFila(item) !== null && code !== "E_CHANNEL_NOT_FOUND") {
      // A recusa já estava na linha dela, e agora o canal também não existe.
      if (canais.size === 0 || item.channelId === undefined || canais.has(item.channelId)) continue;
      contadas.add(ref);
    }
    if (!contadas.has(ref)) {
      contadas.add(ref);
      avisarQueNaoValeu(communityId, { kind: item.kind, code, canal: item.channelName });
    }
    useMessageStore.getState().tirarBolha(ref);
    void api.messageCancelQueued(item.opId).catch(() => undefined);
  }
}

/** O que alguém mudou lá atrás costuma desfazer várias coisas de uma vez: um aviso só. */
const JUNTA_AVISOS_MS = 300;
const naoValeram = new Map<string, AcaoQueNaoValeu[]>();

function avisarQueNaoValeu(communityId: string, acao: AcaoQueNaoValeu): void {
  const juntas = naoValeram.get(communityId);
  if (juntas !== undefined) {
    juntas.push(acao);
    return;
  }
  naoValeram.set(communityId, [acao]);
  setTimeout(() => {
    const acoes = naoValeram.get(communityId) ?? [];
    naoValeram.delete(communityId);
    // Diz a comunidade porque pode não ser a que está aberta.
    const nome = useCommunityStore.getState().remote.communities[communityId]?.name;
    for (const aviso of avisosDoQueNaoValeu(acoes, nome)) useToastStore.getState().showToast(aviso, "error");
  }, JUNTA_AVISOS_MS);
}

/** Valeu aqui, e a ordem de todos a recusou: alguém tinha feito antes algo que a impede. */
function desfeita({ communityId, kind, messageId, channelId, code, written }: EvOpUndone): void {
  if (written !== undefined && messageId !== null && channelId !== null && code !== "E_CHANNEL_NOT_FOUND") {
    const { hasAttachment, ...escrita } = written;
    useMessageStore.getState().desfazerAceita(messageId, { communityId, channelId, ...escrita }, code, !hasAttachment);
    return;
  }
  const canal = channelId === null ? undefined : useCommunityStore.getState().remote.channels[channelId]?.name;
  avisarQueNaoValeu(communityId, { kind, code, canal });
}

/** `query.selfModeration` → o meu timeout: a escrita fecha com o prazo, em vez de cada envio voltar recusado. */
async function sincronizarMeuTimeout(communityId: string): Promise<void> {
  await comExclusao(`eu:${communityId}`, async () => {
    const eu = await api.selfModeration(communityId).catch(() => null);
    if (eu === null) return;
    definirMeuTimeout(communityId, eu.timeoutUntil === undefined ? null : { ate: eu.timeoutUntil, motivo: eu.reason });
  });
}

/** Como está a ligação, e o que escrevi e ainda não chegou a ninguém. */
async function sincronizarLigacao(communityId: string): Promise<void> {
  const d = await api.connection(communityId).catch(() => null);
  if (d === null) return;
  useCommunityStore.getState().aplicarLigacao(communityId, ligacao(d));
  useMessageStore.getState().aplicarEntrega(communityId, d.undelivered);
}

/** O que a comunidade ativa precisa ter carregado. */
export async function abrirComunidade(communityId: string): Promise<void> {
  await Promise.all([
    sincronizarLigacao(communityId),
    sincronizarComunidade(communityId),
    sincronizarMeuTimeout(communityId),
    sincronizarMembros(communityId),
    sincronizarConvites(communityId),
    sincronizarFila(communityId),
    sincronizarModeracao(communityId),
  ]);
}

/**
 * O canal de comunidade de um canal de texto, resolvido na hora do despacho.
 * A store não conhece o mapeamento — este módulo sim (é o que ele existe para).
 */
function comunidadeDoCanal(channelId: string): string {
  const canal = useCommunityStore.getState().remote.channels[channelId];
  // Excluído entre o desenho e o gesto: a mesma recusa que o núcleo daria.
  if (canal === undefined) throw new IpcCommandError({ code: "E_CHANNEL_NOT_FOUND", message: "channel is gone" });
  return canal.communityId;
}

/** Erro de consulta vira falha nomeada; cancelamento nativo não é falha. */
function erroDeEscrita(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

/**
 * O canal de escrita real (§15.4): cada comando responde `{opId, state}` e o
 * desfecho vem por evento — nada aqui espera entrega. Cancelamento do diálogo
 * nativo (`E_CANCELLED`) não é falha: volta como gesto abortado, sem bolha.
 * Os demais códigos sobem como a mensagem do erro, que é o código de §20. Com o
 * núcleo fora do ar, o que se escreve espera por ele (`ateResponder`).
 */
function configurarEscritaDeMensagem(): void {
  useMessageStore.getState().configurarEscrita({
    async enviar(entrada) {
      try {
        const r = await ateResponder(() => api.messageSend({
          communityId: entrada.communityId,
          channelId: entrada.channelId,
          content: entrada.content,
          mentions: entrada.mentions,
          clientRef: entrada.clientRef,
          ...(entrada.replyToId !== undefined ? { replyToId: entrada.replyToId } : {}),
          ...(entrada.threadId !== undefined ? { threadId: entrada.threadId } : {}),
          ...(entrada.attachment !== undefined ? { attachment: entrada.attachment } : {}),
        }));
        return { opId: r.opId };
      } catch (e) {
        if (codigoDoErro(e) === "E_CANCELLED") return { opId: "", cancelado: true };
        throw erroDeEscrita(e);
      }
    },
    reenviar: (opId) => ateResponder(() => api.messageRetry(opId), false).then(() => undefined),
    cancelar: (opId) => ateResponder(() => api.messageCancelQueued(opId), false).then(() => undefined),
    async editar(entrada) {
      const r = await ateResponder(() => api.messageEdit({
        communityId: comunidadeDoCanal(entrada.channelId),
        messageId: entrada.messageId,
        content: entrada.content,
        clientRef: entrada.clientRef,
      }));
      return { opId: r.opId };
    },
    async apagar(entrada) {
      const r = await ateResponder(() => api.messageDelete({
        communityId: comunidadeDoCanal(entrada.channelId),
        messageId: entrada.messageId,
        clientRef: entrada.clientRef,
      }));
      return { opId: r.opId };
    },
    async fixar(entrada) {
      const r = await ateResponder(() => api.messagePin({
        communityId: comunidadeDoCanal(entrada.channelId),
        messageId: entrada.messageId,
        pinned: entrada.pinned,
        clientRef: entrada.clientRef,
      }));
      return { opId: r.opId };
    },
    async reagir(entrada) {
      const r = await ateResponder(() => api.messageReact({
        communityId: comunidadeDoCanal(entrada.channelId),
        messageId: entrada.messageId,
        emoji: entrada.emoji,
        present: entrada.present,
        clientRef: entrada.clientRef,
      }));
      return { opId: r.opId };
    },
    async abrirThread(entrada) {
      const r = await ateResponder(() => api.threadCreate({
        communityId: comunidadeDoCanal(entrada.channelId),
        rootMessageId: entrada.rootMessageId,
        clientRef: entrada.clientRef,
      }));
      return { opId: r.opId };
    },
    /** §15.6 `query.reactors` (DR-47) — quem reagiu; o chip só conhece o total. */
    observarReatores(channelId, messageId, emoji) {
      const communityId = comunidadeDoCanal(channelId);
      void api
        .reactors({ communityId, messageId, emoji })
        .then((dto) => {
          useMessageStore.getState().aplicarReatores(messageId, emoji, {
            total: dto.total,
            identityIds: dto.users.map((u) => u.key),
          });
        })
        .catch(() => {});
    },
    /** §15.6 — respostas além da janela de 50 do canal e o total do fio. */
    observarThread(communityId, threadId) {
      void lerThread(communityId, threadId);
    },
    /** §9 2.2 — a abertura do painel marca leitura; o `unread.changed` dela tira o contador. */
    marcarThreadLida(communityId, threadId) {
      void api
        .threadMarkRead({ communityId, threadId })
        .catch(() => undefined);
    },
  });
}

/** Ainda não havia o que ler: quando uma destas passa, a comunidade é lida inteira. */
const CHEGANDO: ReadonlySet<ConnectionStatus> = new Set(["joining", "opening"]);

/** `null` quando a escrita não veio desta tela. */
const refDo = (ev: { clientRef: string | null; opId: string }): string => ev.clientRef ?? ev.opId;

/**
 * Assinaturas de §15.5. As da lista e as de mensagem valem para qualquer comunidade: a barra lateral
 * mostra todas, e um canal já aberto continua em dia fora da tela. As outras só leem a que está aberta,
 * porque abrir uma comunidade lê tudo dela.
 */
export function assinarSincronizacao(): void {
  const ativa = (): string | null => useCommunityStore.getState().activeCommunityId;
  const daAtiva = (d: unknown): boolean => (d as { communityId?: string })?.communityId === ativa();

  const abrirSeAtiva = (communityId: string): void => {
    if (communityId === ativa()) void abrirComunidade(communityId).then(() => relerMensagensDaComunidade(communityId));
  };

  cliente.subscribe("community.joined", (d) => {
    void sincronizarComunidades();
    abrirSeAtiva((d as { communityId: string }).communityId);
  });
  cliente.subscribe("community.joinFailed", (d) => {
    const { communityId, code } = d as EvJoinFailed;
    const nome = useCommunityStore.getState().remote.communities[communityId]?.name;
    useToastStore
      .getState()
      .showToast(`Sua entrada${nome === undefined ? "" : ` em ${nome}`} não valeu: ${explicarFalha(code)}.`, "error");
    void sincronizarComunidades();
  });
  cliente.subscribe("community.left", () => void sincronizarComunidades());
  cliente.subscribe("community.ended", () => void sincronizarComunidades());
  // §18.4 passo 4 — a cópia virou histórico: a lista traz `removedReason`/`retainUntil`, que é o que
  // faz a tela de U-16 aparecer.
  cliente.subscribe("community.accessRevoked", () => void sincronizarComunidades());
  // §11.4 — o relógio deste computador entrou ou saiu da suspeita.
  cliente.subscribe("core.clockSuspect", () => void sincronizarComunidades());
  cliente.subscribe("community.changed", (d) => {
    void sincronizarComunidades();
    if (daAtiva(d)) void sincronizarComunidade(ativa()!);
  });
  cliente.subscribe("connection.changed", (d) => {
    const ev = d as EvConnectionChanged;
    const store = useCommunityStore.getState();
    const antes = store.remote.communities[ev.communityId]?.connection.status;
    store.aplicarLigacao(ev.communityId, ligacao(ev));
    if (antes !== undefined && (antes === ev.status || !CHEGANDO.has(antes))) return;
    void sincronizarComunidades();
    abrirSeAtiva(ev.communityId);
  });
  cliente.subscribe("community.delivery", (d) => {
    const { communityId, pending } = d as EvDelivery;
    useMessageStore.getState().aplicarEntrega(communityId, pending);
  });
  // "Confirmando", na auditoria, sai quando a ordem até ali não muda mais.
  cliente.subscribe("community.confirmed", (d) => {
    const cid = ativa();
    if (cid === null || !daAtiva(d)) return;
    const { auditLog } = useModerationStore.getState();
    if (auditLog.some((e) => e.communityId === cid && e.confirming === true)) void sincronizarModeracao(cid);
  });
  cliente.subscribe("unread.changed", (d) => {
    const ev = d as EvUnreadChanged;
    if ("threadId" in ev) {
      // Não diz de que canal é a thread, e o que está na tela é o único que mostra isso.
      const aberto = useCommunityStore.getState().activeChannelByCommunity[ev.communityId];
      if (daAtiva(ev) && aberto !== undefined) void sincronizarThreadsNaoLidas(ev.communityId, aberto);
      return;
    }
    notificarNaoLidasDeCanal(ev);
    // Canal que esta tela ainda não conhece: a comunidade nunca foi aberta, ou ele acabou de nascer.
    if (!useCommunityStore.getState().aplicarNaoLidas(ev.channelId, ev)) void sincronizarComunidade(ev.communityId);
  });
  cliente.subscribe("structure.changed", (d) => {
    if (daAtiva(d)) void sincronizarComunidade(ativa()!);
  });
  cliente.subscribe("roles.changed", (d) => {
    if (daAtiva(d)) void sincronizarComunidade(ativa()!);
  });
  cliente.subscribe("members.changed", (d) => {
    const { communityId, identityKeys } = d as { communityId: string; identityKeys?: string[] };
    if (useCommunityStore.getState().remote.communities[communityId]?.room) void sincronizarComunidades();
    // §18.2 — ban e revogação chegam por aqui; o nome de quem escreveu também.
    relerMensagensDaComunidade(communityId);
    if (!daAtiva(d)) return;
    void sincronizarMembros(communityId);
    void sincronizarMeuTimeout(communityId);
    // O meu cargo mudou: o que posso em cada canal (`myPermissions`, §15.6) vem da estrutura.
    const euId = useCommunityStore.getState().remote.euId;
    if (identityKeys?.some((k) => k.toLowerCase() === euId?.toLowerCase())) void sincronizarComunidade(communityId);
  });
  cliente.subscribe("invites.changed", (d) => {
    if (daAtiva(d)) void sincronizarConvites(ativa()!);
  });
  // §15.5 — o fold notifica TODA auditoria nova (punição, cargo, canal, convite
  // revogado): reconsulta as três leituras de moderação da comunidade ativa.
  cliente.subscribe("auditLog.changed", (d) => {
    if (daAtiva(d)) void sincronizarModeracao(ativa()!);
  });

  // ── Mensagens ──────────────────────────────────────────────────────────────
  cliente.subscribe("messages.appended", (d) => {
    const { communityId, channelId } = d as EvMessagesAppended;
    if (useCommunityStore.getState().remote.communities[communityId]?.room) void sincronizarComunidades();
    void canalMudou(communityId, channelId);
  });
  cliente.subscribe("messages.reordered", (d) => {
    const { communityId, channelId, fromSeq } = d as EvMessagesReordered;
    void canalMudou(communityId, channelId, fromSeq);
  });
  // As que entraram antes de outras já lidas: quem lê no fim não rolaria até elas. Num canal que ainda
  // não se abriu elas são novas como as demais.
  cliente.subscribe("messages.late", (d) => {
    const { communityId, channelId, messageIds } = d as EvMessagesLate;
    if (useMessageStore.getState().remoteMessages[channelId] === undefined) return;
    void canalMudou(communityId, channelId).then(() =>
      useMessageStore.getState().avisarAtrasadas(channelId, messageIds),
    );
  });
  cliente.subscribe("message.updated", (d) => relerMensagem(d as EvMessageUpdated));

  // ── O desfecho do que se escreveu (§11.6/§11.7), pelo clientRef ────────────
  cliente.subscribe("message.accepted", (d) => {
    const ev = d as EvMessageAccepted;
    const ref = refDo(ev);
    const assentar = (): void => useMessageStore.getState().assentarAceita(ref, ev.messageId);
    // A mudança já foi pedida ao núcleo, e a tela solta a dela quando ele a mostrar: soltar antes
    // devolveria o texto velho por um instante.
    const leitura = useMessageStore.getState().alvoPorRef[ref] === undefined ? undefined : relendo.get(ev.messageId);
    if (leitura === undefined) assentar();
    else void leitura.then(assentar);
  });
  cliente.subscribe("message.failed", (d) => {
    const ev = d as EvMessageFailed;
    const ref = refDo(ev);
    contarRecusa(ref);
    useMessageStore.getState().marcarFalha(ref, ev.code);
  });
  cliente.subscribe("op.undone", (d) => desfeita(d as EvOpUndone));
  cliente.subscribe("outbox.changed", (d) => void sincronizarFila((d as { communityId: string }).communityId));

  // ── Downloads (§13.4) — a chave do fio é o blobIdHex (emenda de 2026-08-22) ──
  const downloads = useDownloadStore.getState();
  cliente.subscribe("blob.progress", (d) => {
    const { blobIdHex, progress, peers } = d as EvBlobProgress;
    downloads.aplicarProgresso(blobIdHex, Math.round(progress * 100), peers);
  });
  cliente.subscribe("blob.failed", (d) => {
    const { blobIdHex, code } = d as { blobIdHex: string; code: string };
    downloads.aplicarFalha(blobIdHex, code);
  });
  cliente.subscribe("blob.completed", (d) => {
    const blobIdHex = (d as { blobIdHex?: string }).blobIdHex;
    if (typeof blobIdHex === "string") downloads.aplicarConcluido(blobIdHex);
  });
  cliente.subscribe("blob.peerLost", (d) => {
    const ev = d as { blobIdHex?: string; remaining?: number };
    if (typeof ev.blobIdHex === "string" && typeof ev.remaining === "number") {
      downloads.aplicarPeerLost(ev.blobIdHex, ev.remaining);
    }
  });
  cliente.subscribe("blob.unavailable", (d) => {
    const blobIdHex = (d as { blobIdHex?: string }).blobIdHex;
    if (typeof blobIdHex === "string") downloads.aplicarIndisponivel(blobIdHex);
  });
  cliente.subscribe("attachment.corrupt", (d) => {
    const ev = d as { blobIdHex?: string; cause?: string };
    if (typeof ev.blobIdHex === "string") downloads.aplicarCorrompido(ev.blobIdHex, ev.cause ?? "hash");
  });

  // ── §17.6 — presença e "digitando…": não há registro por trás deles, e o evento é o próprio dado ──
  cliente.subscribe("presence.changed", (d) => {
    const { communityId, entries, removed } = d as EvPresenceChanged;
    useCommunityStore.getState().aplicarPresenca(communityId, entries, removed);
  });
  cliente.subscribe("typing.changed", (d) => {
    const { channelId, identityKeys } = d as EvTypingChanged;
    useMessageStore.getState().setTyping(channelId, identityKeys);
  });

  cliente.subscribe("core.ready", () => {
    void sincronizarIdentidade().then(() => sincronizarComunidades());
  });

  // §15.2 4d — depois de um reinício do núcleo, tudo que está na tela é reconsultado.
  registrarResync((motivo) => {
    void sincronizarIdentidade();
    void sincronizarComunidades();
    const cid = ativa();
    if (cid !== null) void abrirComunidade(cid);
    // Um evento perdido pode ter mudado qualquer ponto do que se guarda de qualquer canal.
    for (const id of useCommunityStore.getState().joinedCommunityIds) relerMensagensDaComunidade(id);
    // As preferências de §15.4 são escrita direta no LS com espelho no núcleo, sem fila:
    // uma escrita perdida no crash só aparecia no boot seguinte, quando o núcleo
    // sobrescrevia a escolha da pessoa. `reenviarPreferencias` repõe o que não confirmou e
    // a leitura vem depois — é o resync que faltava.
    void sincronizarPreferencias();
    if (motivo.tipo === "epoch") {
      // §15.2 4d — o núcleo novo não conhece transferência nenhuma do processo morto.
      useDownloadStore.getState().interromperEmVoo();
      // Efêmeros de §17.6: sem sessão de presença do outro lado, quem estava marcado como
      // "digitando" continuaria digitando para sempre.
      useMessageStore.setState({ typingByChannel: {} });
    }
    reentrarVozSePreciso(motivo);
    void voltarAChamadaDireta(motivo);
    resyncDm(motivo);
  });
}

/**
 * Preferências locais de §15.4 — escrita direta no banco deste computador, sem fila.
 * As ações das stores continuam síncronas (o LS é delas); a porta injetada
 * replica a MESMA decisão para o núcleo persistir, sem fila nem retentativa.
 */
function configurarEscritaDePreferencias(): void {
  useSettingsStore.getState().configurarEscrita({
    setDevice: (kind, deviceId) => api.settingsSetDevice({ kind, deviceId }),
    setVolume: (kind, value) => api.settingsSetVolume({ kind, value }),
    setParticipantVolume: (communityId, identityKey, volume) => api.settingsSetParticipantVolume({ communityId, identityKey, volume }),
    setNotifications: (arg) => api.settingsSetNotifications(arg),
    setThirdPartyStun: (enabled) => api.settingsSetThirdPartyStun({ enabled }),
    setCallHelp: (mode) => api.settingsSetCallHelp(mode),
    diagnosticar: () => api.diagRun(),
    lerRede: () => api.preferences().then((p) => p.network),
  });
  useCommunityStore.getState().configurarPreferencias({
    setMuted: async (channelId, muted) => {
      // O canal sabe a comunidade dele; o fio de §15.4 exige as duas chaves.
      const cid = useCommunityStore.getState().remote.channels[channelId]?.communityId;
      if (cid === undefined) return;
      await api.channelSetMuted({ communityId: cid, channelId, muted });
    },
    setCollapsed: async (communityId, categoryId, collapsed) =>
      api.categorySetCollapsed({ communityId, categoryId, collapsed }),
  });
}

/* ─── Onde a pessoa está ─────────────────────────────────────────────────────── */

let lugar: { communityId: string | null; channelId: string | null } = { communityId: null, channelId: null };

/**
 * A tela passou a mostrar este canal. O núcleo guarda o lugar, e cuida primeiro da ligação com quem
 * está nele (§6.15); aqui, o canal é lido.
 */
export function abrirCanal(communityId: string | null, channelId: string | null): void {
  if (lugar.communityId !== communityId || lugar.channelId !== channelId) {
    lugar = { communityId, channelId };
    void api.navSetActive(lugar).catch(() => undefined);
  }
  if (communityId === null || channelId === null) return;
  void sincronizarMensagens(communityId, channelId);
  if (useCommunityStore.getState().remote.channels[channelId]?.type !== "voice") {
    void sincronizarThreadsNaoLidas(communityId, channelId);
  }
}

/**
 * §17.6 — publica o próprio "digitando…", com o teto de 1 / 2 s do fio respeitado AQUI
 * também: o núcleo recusa o excesso com `E_RATE_LIMITED`, e mandar uma request por tecla
 * para colher recusa seria gastar o canal à toa.
 */
const INTERVALO_DE_TYPING_MS = 2_500;
const ultimoTyping = new Map<string, number>();

export function avisarQueEstouDigitando(communityId: string, channelId: string): void {
  const agora = Date.now();
  const ultimo = ultimoTyping.get(channelId) ?? 0;
  if (agora - ultimo < INTERVALO_DE_TYPING_MS) return;
  ultimoTyping.set(channelId, agora);
  // `E_RATE_LIMITED` é desfecho normal de um efêmero: nada a dizer.
  void api.channelTyping({ communityId, channelId }).catch(() => undefined);
}

/** `query.preferences` → dispositivos/volumes/notificações. Uma leitura no boot; mute/recolher já vêm na `query.structure`. */
export async function sincronizarPreferencias(): Promise<void> {
  // A ordem importa: primeiro repor o que a tela decidiu e o núcleo não confirmou, depois
  // ler. Invertida, a leitura traria o valor antigo e apagaria a escolha da pessoa do LS —
  // que é exatamente como a preferência "voltava sozinha" depois de um crash.
  await reenviarPreferencias();
  const p = await api.preferences().catch(() => null);
  if (p === null) return;
  // §3.6/U-35 — dispositivos e volumes são da MÁQUINA, e cada conta tem a própria cópia no
  // núcleo (`local_device_pref` mora no `manifest.db` da conta). Uma conta nova responderia
  // "volume 100, microfone padrão" e apagaria a escolha que a pessoa fez em outra conta.
  // Havendo preferência da máquina guardada aqui, ela manda, e o núcleo desta conta recebe
  // a cópia; sem nada guardado (instalação nova, armazenamento limpo), o núcleo semeia.
  const daMaquina = preferenciasDaMaquinaGuardadas();
  useSettingsStore.getState().aplicarRemoto(daMaquina ? { ...p, device: undefined } : p);
  if (daMaquina) espelharDispositivosNaConta(p.device);
  aplicarHerancaDaContaNova(p.network);
}

/** O núcleo desta conta passa a guardar o que a máquina já escolheu, onde diverge. */
function espelharDispositivosNaConta(device: PreferencesDto["device"] | undefined): void {
  const s = useSettingsStore.getState();
  const ids = [
    ["microphone", s.microphoneId, device?.microphoneId],
    ["camera", s.cameraId, device?.cameraId],
    ["output", s.outputId, device?.outputId],
  ] as const;
  for (const [kind, local, doNucleo] of ids) if (local !== (doNucleo ?? "default")) s.setDevice(kind, local);
  if (device?.inputVolume !== undefined && device.inputVolume !== s.inputVolume) s.setVolume("input", s.inputVolume);
  if (device?.outputVolume !== undefined && device.outputVolume !== s.outputVolume) s.setVolume("output", s.outputVolume);
}

/**
 * U-35 — a conta nova herda da conta de onde foi criada as duas escolhas que mexem com a conexão deste
 * computador: o servidor público e a ajuda nas chamadas dos outros. Uma vez, na primeira sincronização
 * COM identidade (antes dela o núcleo só aceita criar ou restaurar), e só onde a conta ainda está no
 * que o Uniduni traz: escolha da pessoa e ambiente não são sobrescritos.
 */
function aplicarHerancaDaContaNova(rede: RedeDoNucleo | undefined): void {
  if (rede === undefined || useSessao.getState().estado !== "pronto") return;
  const heranca = lerHerancaDaContaNova();
  if (heranca === null) return;
  esquecerHerancaDaContaNova();
  const s = useSettingsStore.getState();
  const { thirdPartyStun: stun, callHelp } = rede;
  if (stun.source === "default" && stun.enabled !== heranca.stunDeTerceiro) s.setStunDeTerceiro(heranca.stunDeTerceiro);
  if (heranca.ajudaNasChamadas !== undefined && heranca.ajudaNasChamadas !== callHelp) s.setAjudaNasChamadas(heranca.ajudaNasChamadas);
}

/**
 * §3.6 — o que o renderer guardou de uma conta que já saiu do registro (uma escrita tardia
 * depois do wipe recria a chave). Só com a lista do main em mãos: sem ela não há órfão.
 */
async function podarEstadoDeContasRemovidas(): Promise<void> {
  const contas = typeof window === "undefined" ? undefined : window.electron?.contas;
  if (contas === undefined) return;
  try {
    const lista = await contas.listar();
    podarContasAusentes(lista.contas.map((c) => c.id));
  } catch {
    // Sem lista, nada é podado.
  }
}

/** Sobe a sessão, injeta a escrita e carrega o primeiro lote. Chamada uma vez, na raiz. */
export async function iniciarSincronizacao(): Promise<void> {
  // Em desenvolvimento o React monta cada componente duas vezes (StrictMode), e o efeito de `Sincronizador`
  // roda duas vezes: sem esta guarda, cada evento do núcleo seria tratado em dobro. Ela é síncrona porque a
  // segunda chamada chega com a primeira ainda no meio dos `await`.
  if (sincronizacaoLigada) return;
  sincronizacaoLigada = true;
  await useSessao.getState().iniciar();
  await primeiraLeitura();
  await ligarProduto();
}

/**
 * A primeira leitura pode vir depois de a tela ter desistido de esperar: por um "Tentar de novo", ou sozinha, quando o
 * núcleo de um computador lento acaba de abrir. O produto se liga nela, senão a tela desenharia sem ouvir mais nada.
 */
function primeiraLeitura(): Promise<void> {
  const leu = ({ estado }: { estado: EstadoDaSessao }) => estado === "pronto" || estado === "sem-identidade";
  if (leu(useSessao.getState())) return Promise.resolve();
  return new Promise((seguir) => {
    const parar = useSessao.subscribe((s) => {
      if (!leu(s)) return;
      parar();
      seguir();
    });
  });
}

/** "Tentar de novo" da tela de falha (§15.2). */
export async function reconectarSincronizacao(): Promise<void> {
  await useSessao.getState().reconectar();
}

/** As assinaturas e o primeiro lote. */
async function ligarProduto(): Promise<void> {
  void podarEstadoDeContasRemovidas();
  configurarEscritaDeMensagem();
  configurarEscritaDePreferencias();
  configurarEscritaDeIdentidade();
  // Ouvir antes de perguntar: o que mudasse entre a resposta e a assinatura não apareceria.
  assinarSincronizacao();
  assinarCicloDoNucleo();
  assinarDm();
  seguirDispositivos([configurarVoz(), assinarDmVoz()]);
  await sincronizarIdentidade();
  await sincronizarComunidades();
  void sincronizarPreferencias();
  void sincronizarConversas();
  void sincronizarPrefsDm();
  const cid = useCommunityStore.getState().activeCommunityId;
  if (cid !== null) await abrirComunidade(cid);
  // Os sons entram por ÚLTIMO, e é o que separa "chegou agora" de "já estava aqui": o
  // primeiro `fold` de uma réplica recém-chegada produz um `unread.changed` por canal, e
  // armar antes disto faria o app subir tocando a caixa de entrada inteira.
  assinarSons();
}

let sincronizacaoLigada = false;
