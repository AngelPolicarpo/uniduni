// A conversa direta vista da tela (§31.16): a classe de cada comando, a forma do que ele leva e a quem ele é entregue. Nada
// se decide aqui. As consultas são abertas (§15.3); dos comandos, só `dm.forget` passa pela caixa nativa, porque apaga.
//
// Quem escreve numa conversa recebe a resposta com o registro já gravado (§31.10): não há fila, nem tentar de novo, nem
// cancelar. O que chega depois é a entrega (`dm.delivered`), que é outra coisa. E nenhum comando devolve, deriva ou mostra
// chave (§31.16.1, §3.2 item 5).
import { chave, inteiro, le, lista, objeto, natural, recusa, sim, talvez, texto, textoLivre, um, type Forma, type Lido } from './argumento.ts';
import { ARQUIVO, PAGINA } from './commands.ts';
import type { AuthClass, IpcServer } from './index.ts';

const CONVERSA = { conversationId: texto };
const MENSAGEM = { ...CONVERSA, messageId: texto };
/** O que `blob.stage` devolveu. O núcleo confere com o que ele mesmo gravou (§13.7 regra 1). */
const ANEXO = objeto({ ...ARQUIVO, name: texto, sizeBytes: natural, kind: natural, hash: chave });

/**
 * O anexo de §31.5 como a composição o recebe. Está declarado aqui, e não importado do `dmCodec`: a fronteira só depende de
 * L2 (§4), e conhece a forma do que atravessa, não o catálogo de registros.
 */
export type DmAttachmentWire = {
  readonly blob: {
    readonly blobsCoreKey: Buffer;
    readonly byteOffset: number;
    readonly blockOffset: number;
    readonly blockLength: number;
    readonly byteLength: number;
  };
  readonly name: string;
  readonly sizeBytes: number;
  readonly kind: number;
  readonly hash: Buffer;
};

const anexoDoFio = ({ blobsCoreKey, blobId, hash, ...resto }: Exclude<ReturnType<typeof ANEXO>, symbol>): DmAttachmentWire =>
  ({ ...resto, blob: { blobsCoreKey: Buffer.from(blobsCoreKey, 'hex'), ...blobId }, hash: Buffer.from(hash, 'hex') });

/** O registro já no log (§31.10): é o que toda escrita devolve. */
export type DmWriteResult = { readonly messageId: string; readonly ordSum: number };

/** §31.15 — por onde chegar à outra ponta. */
export type DmIceServer = {
  readonly urls: string;
  readonly username?: string;
  readonly credential?: string;
  readonly terceiro?: boolean;
};

export type DmQuerySurface = {
  conversations(): unknown;
  conversation(a: { conversationId: string }): unknown;
  messages(a: { conversationId: string; cursor?: string; limit?: number; direction?: 'before' | 'after' }): unknown;
  message(a: { conversationId: string; messageId: string }): unknown;
  prefs(): unknown;
  sharedCommunities(a: { identityKeys: readonly string[] }): unknown;
};

/** §31.16.3 — o teto de pessoas por `query.sharedCommunities`. */
const MAX_CHAVES_EM_COMUM = 500;

type Recusa = { readonly ok: false; readonly code: string; readonly field?: string; readonly limit?: number };
type Feito = { readonly ok: true };

/** O que esta superfície precisa da composição: nem banco, nem registros, nem chaves. */
export type DmSurfaceDeps = {
  /** O nome da conversa sai das chaves das duas pessoas (§31.2). Conversa comigo mesmo é `E_VALIDATION`, em `peerKey`. */
  open(peerKey: Buffer): Promise<(Feito & { conversationId: string; state: string }) | Recusa>;
  /** Cria o meu registro da conversa e escreve a apresentação (§31.9 regra 1). */
  accept(conversationId: string): Promise<(Feito & { state: 'accepted' }) | Recusa>;
  /** Silencioso: nada vai para registro nenhum (§31.9 regra 3). */
  block(conversationId: string): Feito | Recusa;
  unblock(conversationId: string): Promise<(Feito & { state: string }) | Recusa>;
  forget(conversationId: string): Promise<Feito | Recusa>;
  // As cinco escritas de §31.10. Cinco métodos, e não um só com o nome do registro: esse catálogo é de L1. O `clientRef` é o
  // nome que a tela dá ao pedido: repetido com o mesmo, porque a resposta se perdeu, ele não é gravado duas vezes.
  sendMessage(a: { conversationId: string; content: string; attachment?: DmAttachmentWire; replyToId?: string; clientRef?: string }): Promise<DmWriteResult>;
  editMessage(a: { conversationId: string; messageId: string; content: string; clientRef?: string }): Promise<DmWriteResult>;
  /** Deixa a marca de apagada (A26): "não pode ser desfeito" vale para a tela, não para os bytes. */
  deleteMessage(a: { conversationId: string; messageId: string; clientRef?: string }): Promise<DmWriteResult>;
  /** Diz se a reação está lá, e não que ela mudou: repetir não muda nada (A11). */
  react(a: { conversationId: string; messageId: string; emoji: string; present: boolean; clientRef?: string }): Promise<DmWriteResult>;
  /** O nome e a cor com que apareço nesta conversa. */
  setProfile(a: { conversationId: string; displayName?: string; avatarColor?: number }): Promise<DmWriteResult>;
  markRead(conversationId: string): { unreadCount: 0 };
  /** A conversa está na tela: procura-se a outra ponta já. */
  activate(conversationId: string): void;
  /** Vale 5 s e nunca espera em fila: sem ligação, simplesmente não acontece (§31.8). */
  setTyping(conversationId: string, on: boolean): Feito | Recusa;
  /** Quem pode me escrever pela primeira vez (§31.9 regra 5, L-8). */
  setContactPolicy(policy: string): Feito | Recusa;
  /** Chamar ou atender (§31.15). `peerOnCall` pode vir `false` e virar `true` por `dm.callState`. */
  callJoin(conversationId: string, muted: boolean): (Feito & { sessionId: string; peerKey: string; peerOnCall: boolean; peerMuted: boolean }) | Recusa;
  /** O microfone daqui abriu ou fechou. */
  callSetSelf(conversationId: string, a: { muted: boolean }): Feito | Recusa;
  /** Sair de uma chamada que não existe não é erro. */
  callLeave(conversationId: string): void;
  /** Só de dentro da chamada. A resposta muda no meio dela: o computador da outra pessoa só entra na lista quando ela entra. */
  callIceFor(conversationId: string, semCaminho: boolean): Promise<(Feito & { iceServers: readonly DmIceServer[] }) | Recusa>;
  /** O recado vai pela ligação que já existe com ela, e o núcleo não o lê (§17.2). Sem ligação, `E_PEER_UNREACHABLE`. */
  callSignal(a: { conversationId: string; sdp?: string; ice?: string }): Feito | Recusa;
  readonly queries: DmQuerySurface;
};

/** O que a tela recebe de um desfecho: o dado, sem o `ok`, ou a recusa com nome. */
function passa<T extends Feito>(r: T | Recusa): Omit<T, 'ok'> {
  if (!r.ok) return recusa(r.code, { ...(r.field === undefined ? {} : { field: r.field }), ...(r.limit === undefined ? {} : { details: { limit: r.limit } }) });
  const { ok: _ok, ...dado } = r;
  return dado;
}

export function registerDmCommands(server: Pick<IpcServer, 'register'>, deps: DmSurfaceDeps): void {
  const comando = <F extends Forma>(cmd: string, forma: F, faz: (a: Lido<F>) => unknown, classe: AuthClass = 'standard'): void => {
    server.register(cmd, classe, async (bruto) => faz(le(bruto, forma)));
  };
  const consulta = <F extends Forma>(cmd: string, forma: F, faz: (a: Lido<F>) => unknown): void => { comando(cmd, forma, faz, 'open'); };

  comando('dm.open', { peerKey: chave }, async ({ peerKey }) => {
    const { conversationId, state } = passa(await deps.open(Buffer.from(peerKey, 'hex')));
    return { conversationId, state };
  });
  comando('dm.accept', CONVERSA, async (a) => passa(await deps.accept(a.conversationId)));
  comando('dm.unblock', CONVERSA, async (a) => passa(await deps.unblock(a.conversationId)));

  // Bloquear e esquecer encerram a chamada, e desligar vai antes: depois não haveria por onde avisar a outra ponta, e o áudio,
  // que não passa por aqui (§17.2), continuaria. A ordem mora aqui porque há mais de uma montagem desta superfície.
  comando('dm.block', CONVERSA, (a) => {
    deps.callLeave(a.conversationId);
    return passa(deps.block(a.conversationId));
  });
  comando('dm.forget', CONVERSA, async (a) => {
    deps.callLeave(a.conversationId);
    return passa(await deps.forget(a.conversationId));
  }, 'main-confirmed');

  const REF = { clientRef: talvez(texto) };
  comando('dm.send', { ...CONVERSA, content: textoLivre, attachment: talvez(ANEXO), replyToId: talvez(texto), ...REF }, async ({ attachment, ...a }) => {
    const { messageId, ordSum } = await deps.sendMessage({ ...a, ...(attachment === undefined ? {} : { attachment: anexoDoFio(attachment) }) });
    return { messageId, ordSum, state: 'written', ...(a.clientRef === undefined ? {} : { clientRef: a.clientRef }) };
  });
  const escrita = <F extends Forma>(cmd: string, forma: F, faz: (a: Lido<F>) => Promise<DmWriteResult>): void => {
    comando(cmd, forma, async (a) => ({ ordSum: (await faz(a)).ordSum }));
  };
  escrita('dm.edit', { ...MENSAGEM, content: textoLivre, ...REF }, (a) => deps.editMessage(a));
  escrita('dm.delete', { ...MENSAGEM, ...REF }, (a) => deps.deleteMessage(a));
  escrita('dm.react', { ...MENSAGEM, emoji: texto, present: sim, ...REF }, (a) => deps.react(a));
  escrita('dm.setProfile', { ...CONVERSA, displayName: talvez(textoLivre), avatarColor: talvez(inteiro) }, (a) => {
    if (a.displayName === undefined && a.avatarColor === undefined) recusa('E_VALIDATION');
    return deps.setProfile(a);
  });

  comando('dm.markRead', CONVERSA, (a) => deps.markRead(a.conversationId));
  comando('dm.activate', CONVERSA, (a) => { deps.activate(a.conversationId); return {}; });
  comando('dm.setTyping', { ...CONVERSA, on: sim }, (a) => passa(deps.setTyping(a.conversationId, a.on)));
  comando('dm.setContactPolicy', { policy: texto }, (a) => passa(deps.setContactPolicy(a.policy)));

  // A chamada (§31.15): os comandos da voz de uma sala sem a sala. Não há canal, nem lista, nem a quem endereçar: só há uma
  // outra ponta.
  comando('dm.callJoin', { ...CONVERSA, muted: talvez(sim) }, (a) => passa(deps.callJoin(a.conversationId, a.muted === true)));
  comando('dm.callSetSelf', { ...CONVERSA, muted: sim }, (a) => passa(deps.callSetSelf(a.conversationId, { muted: a.muted })));
  comando('dm.callIceFor', { ...CONVERSA, semCaminho: talvez(sim) }, async (a) => passa(await deps.callIceFor(a.conversationId, a.semCaminho === true)));
  comando('dm.callLeave', CONVERSA, (a) => { deps.callLeave(a.conversationId); return {}; });
  comando('dm.signal', { ...CONVERSA, sdp: talvez(textoLivre), ice: talvez(textoLivre) }, (a) => {
    if (a.sdp === undefined && a.ice === undefined) recusa('E_VALIDATION', { field: 'sdp' });
    return passa(deps.callSignal(a));
  });

  // Não há recorte do que se mostra, como nas consultas de moderação (§15.6.1): o que a conversa guarda é do dono do computador.
  consulta('query.dmConversations', {}, () => ({ conversations: deps.queries.conversations() }));
  consulta('query.dmConversation', CONVERSA, (a) => deps.queries.conversation(a));
  consulta('query.dmMessages', { ...CONVERSA, ...PAGINA, direction: talvez(um('before', 'after')) }, (a) => deps.queries.messages(a));
  consulta('query.dmMessage', MENSAGEM, (a) => deps.queries.message(a));
  consulta('query.dmPrefs', {}, () => deps.queries.prefs());
  // Chave repetida não é erro: a resposta é um mapa, e ela aparece uma vez.
  consulta('query.sharedCommunities', { identityKeys: lista(chave) }, ({ identityKeys }) => {
    if (identityKeys.length === 0 || identityKeys.length > MAX_CHAVES_EM_COMUM) recusa('E_VALIDATION', { field: 'identityKeys' });
    return deps.queries.sharedCommunities({ identityKeys });
  });
}
