/**
 * Contrato: o cliente do renderer contra o **roteador real** do núcleo (§15.1, §15.4, §15.6).
 *
 * Os outros testes deste diretório falam com uma porta falsa: provam que o cliente cumpre o
 * protocolo, não que a UI chama os comandos **certo**. A diferença não é acadêmica — foi
 * exatamente aí que passou o defeito de cor: §6.4.2 manda `u8` em material assinado, a UI
 * mandava `"role-blue"`, e nenhum dos 20 testes de transporte tinha como notar, porque a
 * porta falsa aceita qualquer coisa.
 *
 * O que se afirma aqui: **para cada comando que a UI usa, o argumento que a UI monta
 * atravessa a fronteira sem ser recusado por forma**. As dependências são um esboço que
 * recusa tudo, então nada tem efeito; o critério é o código do erro. `E_VALIDATION`,
 * `E_MALFORMED` e `E_UNKNOWN_COMMAND` significam "a fronteira recusou o que você mandou";
 * qualquer outro desfecho significa que o argumento chegou ao domínio.
 *
 * **E o tipo errado nunca passa (B21, fechado em 2026-12-07).** O último `describe` envenena
 * cada campo de cada chamada, um de cada vez, e exige que a fronteira recuse — §15.1 regra 8:
 * forma errada é recusada **antes** de L2. Os dois desfechos que reprovam são o campo
 * descartado ou convertido (`invite.create` com `maxUses` de tipo errado criava convite sem
 * limite; `voice.setSelf` com `muted` de tipo errado respondia `{}` sem fazer nada) e o campo
 * entregue cru ao domínio. O valor — faixa, normalização, tabela fechada — continua de quem
 * conhece a regra, e `core/test/validacao-fronteira.test.ts` mede essa parte contra a
 * composição real.
 *
 * **Custo declarado:** este arquivo importa `core/dist`, então `npm test` no frontend exige
 * o núcleo compilado (`cd core && npm run build`). É acoplamento de teste, não de bundle: o
 * Vite continua sem saber que o núcleo existe, e nada disto entra no produto.
 */

import { beforeAll, describe, expect, it } from "vitest";
// O núcleo não emite `.d.ts`, e ligar `declaration` mudaria o build dele por causa de um
// teste do renderer. Os dois valores entram sem tipo de propósito: importar os tipos de L3
// reintroduziria pelo TIPO o acoplamento que §58.1 evitou pelo VALOR — o contrato
// compartilhado é o quadro de §15.1, não a classe do núcleo. O teste os converte na hora.
// @ts-expect-error — JS sem declaração, por decisão.
import { IpcServer } from "../../../../core/dist/src/l3/ipcRenderer/index.js";
// @ts-expect-error — idem.
import { registraComandos } from "../../../../core/dist/src/l3/ipcRenderer/commands.js";
// @ts-expect-error — idem.
import { registerDmCommands } from "../../../../core/dist/src/l3/ipcRenderer/dmCommands.js";
import { api, cliente } from "../../ipc/api";
import { CATALOGO } from "../../ipc/cores";
import type { RendererPort } from "../../ipc/frames";
import { IpcClient } from "../../ipc/client";

/** Códigos que significam "a fronteira recusou a forma do que você mandou". */
const RECUSA_DE_FORMA = new Set(["E_VALIDATION", "E_MALFORMED", "E_UNKNOWN_COMMAND"]);

const COMUNIDADE = "ab".repeat(32);
const CHAVE = "cd".repeat(32);
const MSG = "msg-1";
const CONVERSA = "ef".repeat(32);
const BLOB_ID = { byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 10 };

/** Tudo o que a fronteira entregou ao domínio (o esboço), em ordem — lido pelo último `describe`. */
const entreguesAoDominio: unknown[][] = [];

/**
 * Esboço recursivo das dependências. Qualquer acesso devolve algo chamável; qualquer chamada
 * recusa com um código próprio. É o suficiente para o argumento atravessar a validação da
 * fronteira e parar logo depois dela, que é onde este teste quer olhar.
 */
function esboco(): unknown {
  const alvo = function () {
    throw Object.assign(new Error("esboço"), { code: "E_ESBOCO" });
  };
  return new Proxy(alvo, {
    get: (_a, prop) => (prop === "then" ? undefined : esboco()),
    apply: (_a, _este, args: unknown[]) => {
      entreguesAoDominio.push(args);
      throw Object.assign(new Error("esboço"), { code: "E_ESBOCO" });
    },
  });
}

/** Par de portas ligando o `IpcPort` do núcleo ao `RendererPort` do renderer. */
function parDePortas(): { nucleo: { postMessage(f: unknown): void; onMessage(l: (f: unknown) => void): void }; renderer: RendererPort } {
  const paraRenderer: Array<(ev: { data: unknown }) => void> = [];
  const paraNucleo: Array<(f: unknown) => void> = [];
  return {
    nucleo: {
      postMessage: (f) => queueMicrotask(() => paraRenderer.forEach((l) => l({ data: f }))),
      onMessage: (l) => paraNucleo.push(l),
    },
    renderer: {
      postMessage: (f) => queueMicrotask(() => paraNucleo.forEach((l) => l(f))),
      addEventListener: (_t, l) => paraRenderer.push(l),
      start: () => undefined,
    },
  };
}

/**
 * Par de portas com a semântica de fila do `MessageChannel` de verdade (§15.1): quadro
 * postado antes do outro lado iniciar fica RETIDO até o `start()` — é o que fez o `hello`
 * do núcleo sobreviver, no smoke de §59, à viagem main → preload → renderer. O par ingênuo
 * acima entrega na hora e nunca pega esta ordem.
 */
function parDePortasComFila(): { nucleo: { postMessage(f: unknown): void; onMessage(l: (f: unknown) => void): void }; renderer: RendererPort } {
  const filaNoRenderer: Array<{ data: unknown }> = [];
  const ouvintesDoNucleo: Array<(f: unknown) => void> = [];
  let ouvinteDoRenderer: ((ev: { data: unknown }) => void) | null = null;
  let iniciada = false;
  return {
    nucleo: {
      postMessage: (f) => {
        if (iniciada) queueMicrotask(() => ouvinteDoRenderer?.({ data: f }));
        else filaNoRenderer.push({ data: f });
      },
      onMessage: (l) => ouvintesDoNucleo.push(l),
    },
    renderer: {
      postMessage: (f) => queueMicrotask(() => ouvintesDoNucleo.forEach((l) => l(f))),
      addEventListener: (_t, l) => {
        ouvinteDoRenderer = l;
      },
      start: () => {
        if (iniciada) return;
        iniciada = true;
        // A fila sai ANTES de qualquer quadro novo — ordem do canal preservada.
        for (const ev of filaNoRenderer.splice(0)) ouvinteDoRenderer?.(ev);
      },
    },
  };
}

interface Servidor {
  sendHello(): void;
  register(cmd: string, ...resto: unknown[]): void;
}

/** O roteador do núcleo, com os comandos todos e o esboço no lugar de quem os faz. */
function servidor(port: unknown, registrados: Set<string>): Servidor {
  const server = new (IpcServer as unknown as new (o: unknown) => Servidor)({
    epoch: 1,
    port,
    // O token é sempre válido aqui: a confirmação nativa é do main, e não é o que se mede.
    tokenVerifier: { consume: () => true },
    identityStatus: { isLoaded: true },
    buildChannel: "prod",
  });
  const registra = server.register.bind(server);
  server.register = (cmd, ...resto) => {
    registrados.add(cmd);
    registra(cmd, ...resto);
  };
  (registraComandos as unknown as (s: unknown, faz: unknown, pronta: unknown) => void)(server, esboco(), () => undefined);
  (registerDmCommands as unknown as (s: unknown, d: unknown) => void)(server, esboco());
  return server;
}

/** Os comandos que o núcleo atende. */
const doNucleo = new Set<string>();

beforeAll(() => {
  const portas = parDePortas();
  const server = servidor(portas.nucleo, doNucleo);

  // `main-confirmed` passa pelo `window.electron` do preload; aqui ele é um duplo.
  (globalThis as unknown as { window: unknown }).window = {
    electron: { requestAuthToken: async () => ({ ok: true, token: "tok" }) },
  };

  cliente.attach(portas.renderer);
  server.sendHello();
});

/** Executa e devolve o código do desfecho — `null` quando deu certo. */
async function codigo(chamada: () => Promise<unknown>): Promise<string | null> {
  try {
    await chamada();
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "E_SEM_CODIGO";
  }
}

/**
 * Cada entrada é um comando que a UI usa, com o argumento que a UI monta — **na forma
 * completa**: todo campo opcional que o tipo de `api.ts` declara vai preenchido, porque o
 * último `describe` só envenena o que está no argumento. Uniões viram duas entradas.
 */
const CHAMADAS: Array<[string, () => Promise<unknown>]> = [
  ["core.status", () => api.coreStatus()],
  ["core.storageCheck", () => api.coreStorageCheck()],
  ["query.identity", () => api.identity()],
  ["identity.create", () => api.identityCreate({ displayName: "Ana", avatarColor: 1 })],
  ["identity.update", () => api.identityUpdate({ displayName: "Ana", avatarColor: 2, avatarRgb: 0x112233, avatarImage: "UklGRg==" })],
  ["identity.update (tirar a foto e a cor livre)", () => api.identityUpdate({ avatarRgb: null, avatarImage: null })],
  ["identity.setPresence", () => api.identitySetPresence("online")],
  ["identity.acceptInsecureKeystore", () => api.identityAcceptInsecureKeystore()],
  ["identity.import", () => api.identityImport({ passphrase: "x".repeat(12) })],
  ["identity.export", () => api.identityExport("x".repeat(12))],
  ["identity.wipe", () => api.identityWipe()],
  ["query.communities", () => api.communities()],
  ["query.community", () => api.community(COMUNIDADE)],
  ["query.connection", () => api.connection(COMUNIDADE)],
  ["query.structure", () => api.structure(COMUNIDADE)],
  [
    "query.messages",
    () => api.messages({ communityId: COMUNIDADE, channelId: "ch", cursor: "c1", limit: 50, direction: "before" }),
  ],
  ["query.message", () => api.message({ communityId: COMUNIDADE, messageId: MSG })],
  ["query.thread", () => api.thread({ communityId: COMUNIDADE, threadId: "th", cursor: "c1", limit: 50 })],
  [
    "query.thread.unread",
    () => api.threadUnread({ communityId: COMUNIDADE, channelId: "ch", cursor: "c1", limit: 20 }),
  ],
  ["query.pinned", () => api.pinned({ communityId: COMUNIDADE, channelId: "ch", cursor: "c1", limit: 20 })],
  ["query.files", () => api.files({ communityId: COMUNIDADE, channelId: "ch", cursor: "c1", limit: 20 })],
  ["query.links", () => api.links({ communityId: COMUNIDADE, channelId: "ch", cursor: "c1", limit: 20 })],
  ["query.reactors", () => api.reactors({ communityId: COMUNIDADE, messageId: MSG, emoji: "👍", limit: 20 })],
  ["query.members", () => api.members({ communityId: COMUNIDADE, limit: 100, cursor: "c1" })],
  [
    "query.members (filtrado)",
    () =>
      api.membersFiltrados({
        communityId: COMUNIDADE,
        filter: { query: "an", roleId: "r1", onlyOnline: true },
        cursor: "c1",
        limit: 100,
      }),
  ],
  ["query.member", () => api.member({ communityId: COMUNIDADE, identityKey: CHAVE })],
  ["query.roles", () => api.roles(COMUNIDADE)],
  ["query.bans", () => api.bans({ communityId: COMUNIDADE, cursor: "c1", limit: 20 })],
  ["query.timeouts", () => api.timeouts({ communityId: COMUNIDADE, cursor: "c1", limit: 20 })],
  [
    "query.auditLog",
    () => api.auditLog({ communityId: COMUNIDADE, type: "mod.ban", byKey: CHAVE, from: 1, cursor: "c1", limit: 20 }),
  ],
  ["query.invites", () => api.invites(COMUNIDADE)],
  ["query.outbox", () => api.outbox(COMUNIDADE)],
  ["query.preferences", () => api.preferences()],
  ["query.avatarImage", () => api.avatarImage(CHAVE)],
  ["query.selfModeration", () => api.selfModeration(COMUNIDADE)],
  ["query.resolveMessageLink", () => api.resolveMessageLink("A".repeat(69))],
  [
    "query.search",
    () =>
      api.search({
        communityId: COMUNIDADE,
        query: "teste",
        filters: { authorKey: CHAVE, channelId: "ch", date: "7d", kind: "attachment" },
        scopeChannelId: "ch",
        limitPerGroup: 5,
      }),
  ],
  [
    "message.send",
    () =>
      api.messageSend({
        communityId: COMUNIDADE,
        channelId: "ch",
        content: "oi",
        mentions: [CHAVE],
        clientRef: "cr",
        replyToId: MSG,
        threadId: "th",
        attachment: { ticketId: "tk" },
      }),
  ],
  ["message.edit", () => api.messageEdit({ communityId: COMUNIDADE, messageId: MSG, content: "oi", clientRef: "cr" })],
  ["message.delete", () => api.messageDelete({ communityId: COMUNIDADE, messageId: MSG, reason: "r", clientRef: "cr" })],
  ["message.pin", () => api.messagePin({ communityId: COMUNIDADE, messageId: MSG, pinned: true, clientRef: "cr" })],
  [
    "message.react",
    () => api.messageReact({ communityId: COMUNIDADE, messageId: MSG, emoji: "👍", present: true, clientRef: "cr" }),
  ],
  ["thread.create", () => api.threadCreate({ communityId: COMUNIDADE, rootMessageId: MSG, clientRef: "cr" })],
  ["message.retry", () => api.messageRetry("op-1")],
  ["message.cancelQueued", () => api.messageCancelQueued("op-1")],
  ["channel.markRead", () => api.channelMarkRead({ communityId: COMUNIDADE, channelId: "ch" })],
  ["thread.markRead", () => api.threadMarkRead({ communityId: COMUNIDADE, threadId: "th" })],
  ["channel.typing", () => api.channelTyping({ communityId: COMUNIDADE, channelId: "ch" })],
  ["channel.setMuted", () => api.channelSetMuted({ communityId: COMUNIDADE, channelId: "ch", muted: true })],
  ["category.setCollapsed", () => api.categorySetCollapsed({ communityId: COMUNIDADE, categoryId: "cat", collapsed: true })],
  ["nav.setActive", () => api.navSetActive({ communityId: COMUNIDADE, channelId: "ch" })],
  ["nav.setActive (em lugar nenhum)", () => api.navSetActive({ communityId: null, channelId: null })],
  ["settings.setDevice", () => api.settingsSetDevice({ kind: "microphone", deviceId: "dev" })],
  ["settings.setVolume", () => api.settingsSetVolume({ kind: "input", value: 80 })],
  [
    "settings.setParticipantVolume",
    () => api.settingsSetParticipantVolume({ communityId: COMUNIDADE, identityKey: CHAVE, volume: 80 }),
  ],
  ["settings.setCallHelp", () => api.settingsSetCallHelp("sempre")],
  ["settings.setNotifications", () => api.settingsSetNotifications({ enabled: true })],
  [
    "settings.setNotifications (comunidade)",
    () => api.settingsSetNotifications({ communityId: COMUNIDADE, level: "mentions" }),
  ],
  ["settings.setThirdPartyStun", () => api.settingsSetThirdPartyStun({ enabled: true })],
  [
    "community.create",
    () => api.communityCreate({ name: "Nova", iconEmoji: "🎲", iconColor: 1, description: "d", iconImage: "UklGRg==" }),
  ],
  [
    "community.update",
    () =>
      api.communityUpdate({ communityId: COMUNIDADE, name: "N", iconEmoji: "🎲", iconColor: 2, description: "d", iconImage: "UklGRg==" }),
  ],
  ["community.update (tirar a imagem)", () => api.communityUpdate({ communityId: COMUNIDADE, iconImage: null })],
  ["community.leave", () => api.communityLeave(COMUNIDADE)],
  ["community.end", () => api.communityEnd({ communityId: COMUNIDADE, reason: "fim" })],
  ["community.forget", () => api.communityForget(COMUNIDADE)],
  ["community.useHere", () => api.communityUseHere(COMUNIDADE)],
  [
    "channel.create",
    () =>
      api.channelCreate({
        communityId: COMUNIDADE,
        categoryId: "cat",
        type: 1,
        name: "voz",
        topic: "t",
        readOnlyForRoleIds: ["r1"],
        speechMode: 1,
        queueTurnSeconds: 60,
        maxParticipants: 8,
        afterChannelId: "ch0",
      }),
  ],
  [
    "channel.update",
    () =>
      api.channelUpdate({
        communityId: COMUNIDADE,
        channelId: "ch",
        name: "geral",
        topic: "t",
        readOnlyForRoleIds: ["r1"],
        speechMode: 1,
        queueTurnSeconds: 60,
        maxParticipants: 8,
      }),
  ],
  ["channel.update (sem limite)", () => api.channelUpdate({ communityId: COMUNIDADE, channelId: "ch", maxParticipants: null })],
  ["channel.move", () => api.channelMove({ communityId: COMUNIDADE, channelId: "ch", categoryId: "cat", afterChannelId: "ch0" })],
  ["channel.delete", () => api.channelDelete({ communityId: COMUNIDADE, channelId: "ch" })],
  ["category.create", () => api.categoryCreate({ communityId: COMUNIDADE, name: "Geral", afterCategoryId: "cat0" })],
  ["category.rename", () => api.categoryRename({ communityId: COMUNIDADE, categoryId: "cat", name: "Geral" })],
  ["category.move", () => api.categoryMove({ communityId: COMUNIDADE, categoryId: "cat", afterCategoryId: "cat0" })],
  [
    "overwrite.set",
    () =>
      api.overwriteSet({
        communityId: COMUNIDADE,
        scope: "channel",
        scopeId: "ch",
        roleId: "r1",
        allow: ["pin_messages"],
        deny: ["send_messages"],
      }),
  ],
  ["channel.syncPermissions", () => api.channelSyncPermissions({ communityId: COMUNIDADE, channelId: "ch" })],
  ["category.delete", () => api.categoryDelete({ communityId: COMUNIDADE, categoryId: "cat", deleteChannels: true })],
  ["category.delete (mover)", () => api.categoryDelete({ communityId: COMUNIDADE, categoryId: "cat", moveChannelsTo: "cat2" })],
  [
    "role.create",
    () =>
      api.roleCreate({
        communityId: COMUNIDADE,
        name: "Mod",
        color: 6,
        colorRgb: 0x112233,
        permissions: ["kick_members"],
        mentionable: false,
        afterRoleId: "r0",
      }),
  ],
  [
    "role.update",
    () =>
      api.roleUpdate({
        communityId: COMUNIDADE,
        roleId: "r1",
        name: "Mod",
        color: 3,
        colorRgb: 0x112233,
        permissions: ["kick_members"],
        mentionable: true,
      }),
  ],
  ["role.move", () => api.roleMove({ communityId: COMUNIDADE, roleId: "r1", afterRoleId: "r2" })],
  ["role.move (antes)", () => api.roleMove({ communityId: COMUNIDADE, roleId: "r1", beforeRoleId: "r2" })],
  ["role.delete", () => api.roleDelete({ communityId: COMUNIDADE, roleId: "r1" })],
  ["member.setRoles", () => api.memberSetRoles({ communityId: COMUNIDADE, targetKey: CHAVE, roleIds: ["r1"] })],
  ["member.setNickname", () => api.memberSetNickname({ communityId: COMUNIDADE, nickname: "Aninha" })],
  ["member.setNickname (tirar)", () => api.memberSetNickname({ communityId: COMUNIDADE, nickname: null })],
  ["voice.join", () => api.voiceJoin({ communityId: COMUNIDADE, channelId: "ch", muted: true, deafened: false })],
  ["voice.leave", () => api.voiceLeave("s1")],
  ["voice.leave (a que houver)", () => api.voiceLeave()],
  ["voice.iceFor", () => api.voiceIceFor(CHAVE)],
  ["voice.iceFor (sem caminho)", () => api.voiceIceFor(CHAVE, true)],
  ["voice.setSelf", () => api.voiceSetSelf({ muted: true, deafened: false, cameraOn: true, speaking: false })],
  ["voice.muteParticipant", () => api.voiceMuteParticipant({ identityKey: CHAVE, muted: true })],
  ["voice.moderate", () => api.voiceModerate({ communityId: COMUNIDADE, channelId: "ch", identityKey: CHAVE, action: "move", destination: "palco" })],
  ["voice.signal", () => api.voiceSignal({ peerKey: CHAVE, sdp: "v=0" })],
  ["voice.signal (ice)", () => api.voiceSignal({ peerKey: CHAVE, ice: "{}" })],
  ["music.start", () => api.musicStart()],
  ["voice.queueJoin", () => api.voiceQueueJoin({ communityId: COMUNIDADE, channelId: "ch" })],
  ["voice.queueLeave", () => api.voiceQueueLeave({ communityId: COMUNIDADE, channelId: "ch" })],
  ["voice.queueChoice", () => api.voiceQueueChoice({ communityId: COMUNIDADE, channelId: "ch", action: "repeat" })],
  ["voice.queueModerate (move)", () => api.voiceQueueModerate({ communityId: COMUNIDADE, channelId: "ch", action: "move", targetKey: CHAVE, position: 0 })],
  [
    "voice.queueModerate",
    () => api.voiceQueueModerate({ communityId: COMUNIDADE, channelId: "ch", action: "addTime", targetKey: CHAVE, seconds: 30 }),
  ],
  ["query.voiceQueue", () => api.voiceQueue({ communityId: COMUNIDADE, channelId: "ch" })],
  ["share.start", () => api.shareStart({ channelId: "ch", quality: "balanced" })],
  ["share.stop", () => api.shareStop({ sessionId: "s1" })],
  ["share.setQuality", () => api.shareSetQuality({ sessionId: "s1", quality: "low" })],
  ["share.join", () => api.shareJoin({ sessionId: "s1" })],
  ["share.leave", () => api.shareLeave({ sessionId: "s1" })],
  ["share.report", () => api.shareReport({ sessionId: "s1", samples: [{ viewerKey: CHAVE, rttMs: 40, lossPct: 1 }] })],
  ["mod.kick", () => api.modKick({ communityId: COMUNIDADE, targetKey: CHAVE, reason: "spam" })],
  ["mod.ban", () => api.modBan({ communityId: COMUNIDADE, targetKey: CHAVE, reason: "spam" })],
  ["mod.revokeBan", () => api.modRevokeBan({ communityId: COMUNIDADE, targetKey: CHAVE })],
  [
    "mod.timeout",
    () => api.modTimeout({ communityId: COMUNIDADE, targetKey: CHAVE, until: Date.now() + 3600_000, reason: "spam" }),
  ],
  ["mod.removeTimeout", () => api.modRemoveTimeout({ communityId: COMUNIDADE, targetKey: CHAVE })],
  ["invite.create", () => api.inviteCreate({ communityId: COMUNIDADE, expiresInDays: 7, maxUses: 5, label: "amigos" })],
  ["invite.revoke", () => api.inviteRevoke({ communityId: COMUNIDADE, invitePublicKey: CHAVE })],
  ["invite.resolve", () => api.inviteResolve("0123456789ABCDEF")],
  ["invite.redeem", () => api.inviteRedeem({ codeOrLink: "0123456789ABCDEF", displayName: "Ana" })],
  ["file.pickForAttachment", () => api.filePickForAttachment(COMUNIDADE)],
  ["file.stageImage", () => api.fileStageImage(COMUNIDADE, new ArrayBuffer(32))],
  ["blob.stage", () => api.blobStage("ticket-1")],
  ["blob.download", () => api.blobDownload({ communityId: COMUNIDADE, blobsCoreKey: CHAVE, blobId: BLOB_ID })],
  ["blob.preview", () => api.blobPreview({ communityId: COMUNIDADE, blobsCoreKey: CHAVE, blobId: BLOB_ID, offset: 0 })],
  ["storage.resources", () => api.storageResources()],
  ["storage.preserve", () => api.storagePreserve("video", true)],
  ["blob.cancel", () => api.blobCancel({ blobsCoreKey: CHAVE, blobId: BLOB_ID })],
  ["blob.reveal", () => api.blobReveal({ blobsCoreKey: CHAVE, blobId: BLOB_ID, mode: "folder" })],
  ["diag.run", () => api.diagRun()],
  ["diag.snapshot", () => api.diagSnapshot()],
  ["core.reproject", () => api.coreReproject(COMUNIDADE)],
  ["core.shutdown", () => api.coreShutdown()],
  // §31.16 — a conversa direta.
  ["dm.open", () => api.dmOpen(CHAVE)],
  ["dm.accept", () => api.dmAccept(CONVERSA)],
  ["dm.block", () => api.dmBlock(CONVERSA)],
  ["dm.unblock", () => api.dmUnblock(CONVERSA)],
  [
    "dm.send",
    () =>
      api.dmSend({
        conversationId: CONVERSA,
        content: "oi",
        attachment: { blobsCoreKey: CHAVE, blobId: BLOB_ID, name: "a.png", sizeBytes: 10, kind: 1, hash: CHAVE },
        replyToId: "m0",
        clientRef: "cr",
      }),
  ],
  ["dm.edit", () => api.dmEdit({ conversationId: CONVERSA, messageId: "m1", content: "oi" })],
  ["dm.delete", () => api.dmDelete({ conversationId: CONVERSA, messageId: "m1" })],
  ["dm.react", () => api.dmReact({ conversationId: CONVERSA, messageId: "m1", emoji: "👍", present: true })],
  ["dm.setProfile", () => api.dmSetProfile({ conversationId: CONVERSA, displayName: "Ana", avatarColor: 2 })],
  ["dm.markRead", () => api.dmMarkRead(CONVERSA)],
  ["dm.setTyping", () => api.dmSetTyping({ conversationId: CONVERSA, on: true })],
  ["dm.setContactPolicy", () => api.dmSetContactPolicy("shared-community")],
  ["dm.forget", () => api.dmForget(CONVERSA)],
  ["dm.callJoin", () => api.dmCallJoin(CONVERSA, true)],
  ["dm.callSetSelf", () => api.dmCallSetSelf(CONVERSA, true)],
  ["dm.callIceFor", () => api.dmCallIceFor(CONVERSA)],
  ["dm.callIceFor (sem caminho)", () => api.dmCallIceFor(CONVERSA, true)],
  ["dm.callLeave", () => api.dmCallLeave(CONVERSA)],
  ["dm.signal", () => api.dmSignal({ conversationId: CONVERSA, sdp: "v=0" })],
  ["dm.signal (ice)", () => api.dmSignal({ conversationId: CONVERSA, ice: "{}" })],
  ["dm.activate", () => api.dmActivate(CONVERSA)],
  ["query.dmConversations", () => api.dmConversations()],
  ["query.dmConversation", () => api.dmConversation(CONVERSA)],
  ["query.dmMessages", () => api.dmMessages({ conversationId: CONVERSA, cursor: "c1", limit: 50, direction: "before" })],
  ["query.dmMessage", () => api.dmMessage({ conversationId: CONVERSA, messageId: "m1" })],
  ["query.dmPrefs", () => api.dmPrefs()],
  ["query.sharedCommunities", () => api.sharedCommunities([CHAVE])],
];

describe("o roteador real aceita a forma dos argumentos que a UI monta", () => {
  for (const [nome, chamada] of CHAMADAS) {
    it(nome, async () => {
      const c = await codigo(chamada);
      expect(c === null || !RECUSA_DE_FORMA.has(c), `${nome} recusado na fronteira com ${c}`).toBe(true);
    });
  }
});

describe("a lista cobre os dois lados", () => {
  it("toda chamada que a tela sabe fazer está aqui", () => {
    const corpos = CHAMADAS.map(([, chamada]) => String(chamada)).join("\n");
    expect(Object.keys(api).filter((nome) => !new RegExp(`\\b${nome}\\)?\\(`).test(corpos))).toEqual([]);
  });

  it("e todo comando do núcleo tem quem o chame", () => {
    const usados = new Set(CHAMADAS.map(([nome]) => nome.split(" ")[0]));
    expect([...doNucleo].filter((cmd) => !usados.has(cmd))).toEqual([]);
  });
});

describe("o teste tem dente", () => {
  it("cor como string em `role.create` é recusada — o defeito que motivou este arquivo", async () => {
    const c = await codigo(() =>
      api.roleCreate({
        communityId: COMUNIDADE,
        name: "Mod",
        // @ts-expect-error — o erro que o tipo agora impede e que o roteador recusava.
        color: "role-neutral",
        permissions: [],
        mentionable: false,
      }),
    );
    expect(c).toBe("E_VALIDATION");
  });

  it("`mentionable` fora do tipo também é recusado na fronteira", async () => {
    const c = await codigo(() =>
      // @ts-expect-error — mesma classe de erro, outro campo.
      api.roleCreate({ communityId: COMUNIDADE, name: "Mod", color: 1, permissions: [], mentionable: "sim" }),
    );
    expect(c).toBe("E_VALIDATION");
  });

  it("a FAIXA de §6.4.2 não é do roteador: 8 passa a fronteira e quem recusa é o fold", async () => {
    // Registrar isto é o ponto: a fronteira confere o tipo, o `fold` confere o valor. Um
    // teste que afirmasse "8 é recusado aqui" estaria descrevendo um núcleo que não existe.
    const c = await codigo(() =>
      api.roleCreate({ communityId: COMUNIDADE, name: "X", color: CATALOGO.length, permissions: [], mentionable: false }),
    );
    expect(c).toBe("E_ESBOCO");
  });

  it("comando inexistente é `E_UNKNOWN_COMMAND`", async () => {
    expect(await codigo(() => cliente.request("nao.existe", {}))).toBe("E_UNKNOWN_COMMAND");
  });
});

/*
 * ── B21 (fechado em 2026-12-07) — o tipo errado nunca passa ──────────────────────────────
 *
 * Cada campo de cada chamada acima é trocado, um de cada vez, por um valor de outro tipo
 * (objeto no lugar de escalar ou lista; texto no lugar de objeto), e a fronteira tem de
 * recusar (`E_VALIDATION`/`E_MALFORMED`). Os dois outros desfechos reprovam:
 *
 * - **descartado ou convertido**: o pedido segue com outro significado. Era assim que
 *   `invite.create` com `maxUses: "5"` criava convite sem limite;
 * - **entregue cru ao domínio**: o valor chega intacto a quem só devia receber forma já
 *   conferida (§15.1 regra 8). Era assim que `identity.create` deixava o tipo da cor para a
 *   composição — o caminho pelo qual o defeito de cor de §58 sobreviveu.
 *
 * A única exceção é norma escrita, e está em `DESCARTES_NORMATIVOS` com a seção que a manda.
 * A igualdade vale nos dois sentidos: descarte novo reprova, e exceção que deixou de
 * acontecer também — a lista não envelhece calada.
 */

/** `comando · caminho` → a regra normativa que manda descartar em vez de recusar. */
const DESCARTES_NORMATIVOS = new Map<string, string>([
  ["share.report · samples.0", "§17.5, emenda de 2026-08-25: amostra malformada é descartada, nunca recusada"],
  ["share.report · samples.0.viewerKey", "idem"],
  ["share.report · samples.0.rttMs", "idem"],
  ["share.report · samples.0.lossPct", "idem"],
]);

type Desfecho = "fronteira" | "cru" | "perdido";

/** Os caminhos de folha de um argumento: objetos por chave; listas pelo todo e pelo 1º item. */
function caminhos(valor: unknown, prefixo: string[] = []): string[][] {
  if (valor === null || typeof valor !== "object") return prefixo.length > 0 ? [prefixo] : [];
  const saida: string[][] = prefixo.length > 0 ? [prefixo] : [];
  if (Array.isArray(valor)) {
    if (valor.length > 0) saida.push(...caminhos(valor[0], [...prefixo, "0"]).filter((c) => c.length > prefixo.length));
    return saida;
  }
  for (const [k, v] of Object.entries(valor)) saida.push(...caminhos(v, [...prefixo, k]));
  return saida;
}

/** Cópia do argumento com o valor do caminho trocado por um de outro tipo. */
function envenenar(arg: unknown, caminho: string[], marca: string): { arg: unknown; veneno: unknown } {
  const copia = structuredClone(arg) as Record<string, unknown>;
  let alvo: Record<string, unknown> = copia;
  for (const passo of caminho.slice(0, -1)) alvo = alvo[passo] as Record<string, unknown>;
  const ultimo = caminho[caminho.length - 1]!;
  const original = alvo[ultimo];
  const veneno =
    original !== null && typeof original === "object" && !Array.isArray(original) ? `veneno:${marca}` : { veneno: marca };
  alvo[ultimo] = veneno;
  return { arg: copia, veneno };
}

/** O veneno chegou ao domínio intacto? Busca profunda no que o esboço recebeu. */
function chegouIntacto(veneno: unknown, entregue: unknown, profundidade = 0): boolean {
  if (profundidade > 8) return false;
  if (typeof veneno === "string") {
    if (entregue === veneno) return true;
  } else if (
    entregue !== null &&
    typeof entregue === "object" &&
    (entregue as { veneno?: unknown }).veneno === (veneno as { veneno: unknown }).veneno
  ) {
    return true;
  }
  if (entregue === null || typeof entregue !== "object" || entregue instanceof Uint8Array) return false;
  return Object.values(entregue).some((v) => chegouIntacto(veneno, v, profundidade + 1));
}

describe("B21 — campo de tipo errado é recusado na fronteira, nunca descartado nem entregue cru", () => {
  const resultado = new Map<string, Desfecho>();
  /** O código com que a chamada envenenada terminou — vai na mensagem de quem reprova. */
  const codigos = new Map<string, string | null>();
  const PIOR: Record<Desfecho, number> = { fronteira: 0, cru: 1, perdido: 2 };

  beforeAll(async () => {
    const capturadas: Array<{ nome: string; cmd: string; arg: unknown; token?: string }> = [];
    const original = cliente.request.bind(cliente);
    let atual = "";
    (cliente as { request: unknown }).request = (cmd: string, arg: unknown, token?: string, t?: number) => {
      capturadas.push({ nome: atual, cmd, arg, ...(token !== undefined ? { token } : {}) });
      return original(cmd, arg, token, t);
    };
    try {
      for (const [nome, chamada] of CHAMADAS) {
        atual = nome;
        await codigo(chamada);
      }
    } finally {
      (cliente as { request: unknown }).request = original;
    }
    // `blob.reveal` refaz com token quando o núcleo pede confirmação: a última captura de
    // cada nome é a que vale.
    const porNome = new Map(capturadas.map((c) => [c.nome, c]));
    let n = 0;
    for (const c of porNome.values()) {
      for (const caminho of caminhos(c.arg)) {
        const { arg, veneno } = envenenar(c.arg, caminho, String(++n));
        entreguesAoDominio.length = 0;
        const r = await codigo(() => original(c.cmd, arg, c.token));
        const chave = `${c.cmd} · ${caminho.join(".")}`;
        const desfecho: Desfecho =
          r !== null && RECUSA_DE_FORMA.has(r)
            ? "fronteira"
            : entreguesAoDominio.some((args) => chegouIntacto(veneno, args))
              ? "cru"
              : "perdido";
        // A mesma chave pode vir de duas chamadas (uniões): o pior desfecho vale.
        const anterior = resultado.get(chave);
        if (anterior === undefined || PIOR[desfecho] > PIOR[anterior]) {
          resultado.set(chave, desfecho);
          codigos.set(chave, r);
        }
      }
    }
  }, 60_000);

  const listar = (d: Desfecho) =>
    [...resultado]
      .filter(([, x]) => x === d)
      .map(([k]) => k)
      .sort();

  it("a sonda envenenou campos de todas as chamadas", () => {
    expect(resultado.size).toBeGreaterThan(250);
  });

  it("nenhum campo de tipo errado chega cru ao domínio", () => {
    expect(listar("cru"), "§15.1 regra 8 — confira o tipo na fronteira, antes de L2").toEqual([]);
  });

  it("os únicos campos descartados são os que a norma manda descartar", () => {
    const perdidos = listar("perdido").map((k) => (DESCARTES_NORMATIVOS.has(k) ? k : `${k} → ${codigos.get(k) ?? "ok"}`));
    expect(perdidos, "a fronteira seguiu sem o campo de tipo errado — recuse com E_VALIDATION").toEqual(
      [...DESCARTES_NORMATIVOS.keys()].sort(),
    );
  });
});

describe("a ordem que o smoke de §59 pegou: `hello` postado antes do attach", () => {
  // Linha do tempo real da partida fria: o núcleo termina o boot e posta o `hello` na porta
  // 1 enquanto a porta 2 ainda não chegou ao renderer. O quadro tem de sobreviver à fila do
  // canal e resolver o `waitForHello` no `start()` — sem reenvio, porque §15.1 manda o hello
  // ser o PRIMEIRO quadro de todo canal, uma vez só.
  async function canalComHelloAntecipado(): Promise<{ renderer: RendererPort }> {
    const portas = parDePortasComFila();
    servidor(portas.nucleo, new Set()).sendHello();
    return portas;
  }

  function clienteAtrasado(): { clienteLocal: IpcClient; hello: Promise<unknown> } {
    const clienteLocal = new IpcClient();
    const hello = clienteLocal.waitForHello(1000);
    return { clienteLocal, hello };
  }

  it("o quadro retido resolve o `waitForHello` quando a porta é anexada", async () => {
    const portas = await canalComHelloAntecipado();
    await new Promise((r) => setTimeout(r, 0));
    const { clienteLocal, hello } = clienteAtrasado();
    clienteLocal.attach(portas.renderer);
    await expect(hello).resolves.toMatchObject({ epoch: 1, coreVersion: "1.0.0" });
  });

  it("e o canal fica útil depois: request e resposta também cruzam a fila", async () => {
    const portas = await canalComHelloAntecipado();
    await new Promise((r) => setTimeout(r, 0));
    const { clienteLocal, hello } = clienteAtrasado();
    clienteLocal.attach(portas.renderer);
    await hello;
    const resposta = clienteLocal.request("core.status");
    // O esboço recusa o conteúdo, mas com outro código: o que importa é que o par com fila
    // levou o `req` ao roteador e trouxe o `res` de volta pelo mesmo caminho.
    await expect(resposta).rejects.toMatchObject({ code: "E_ESBOCO" });
  });
});
