// `DmState` — §31.7.2, schema exato.
//
// Tudo aqui é derivado dos dois logs e recomputável. O `dmFold` **nunca** lê `view.db` nem
// `manifest.db` (§1.3 regra 1): recebe o `DmState` como argumento e devolve o próximo.
//
// **O que §31.7.2 diz que não existe, e não existe:** `members`, `roles`, `channels`,
// `categories`, `invites`, `joinedByInvite`, `relays`, `lastAuthorSeq` por escopo, cota
// determinística (§31.18 explica por que R-15 não tem análogo). `O(mensagens)` é o único
// termo que cresce, e vale para ele a mesma regra de residência de §8.1.
//
// A mutação é copy-on-write por container e por entidade (`DmDraft`), pela mesma razão de
// `fold/state.ts`: §31.7.1 exige que `next` difira de `prev` só no que o registro mudou, e
// pagar O(estado) por registro seria inviável. As mensagens não moram aqui: quem interpreta dá uma forma de
// consultá-las (`DmMessages`), que no produto é o próprio banco.

import { DM_MAX_UNKNOWN_TAGS } from './constants.ts';
import type { DmEffect } from './effects.ts';

export type Id = string;
export type KeyHex = string;

/** Qual dos dois logs — as coordenadas fixas de §31.6, `lo`/`hi` ordenados por byte (§31.2). */
export type DmOrigin = 'lo' | 'hi';

export const DM_ORIGINS: readonly DmOrigin[] = ['lo', 'hi'];

export function otherSide(o: DmOrigin): DmOrigin {
  return o === 'lo' ? 'hi' : 'lo';
}

/** O que as regras perguntam sobre uma mensagem. O resto dela só interessa a quem mostra. */
export type DmMessageMeta = {
  readonly author: Buffer;
  readonly deletedAt?: number;
  /** RD-9 — os emojis com ao menos uma reação, e de que lados. Tirar a última devolve a vaga, como em R-23. */
  readonly reactions: ReadonlyMap<string, ReadonlySet<DmOrigin>>;
};

/** As mensagens da conversa até a posição que o estado descreve. */
export interface DmMessages {
  get(id: Id): DmMessageMeta | undefined;
  has(id: Id): boolean;
  /** As mesmas, com esta mensagem assim. No banco quem muda são os efeitos, e ele devolve a si mesmo. */
  com(id: Id, meta: DmMessageMeta): DmMessages;
}

/** Num mapa que não muda: cada mensagem nova é outro mapa. Para interpretar fora do banco (testes, comparações). */
export class DmMessagesEmMemoria implements DmMessages {
  readonly #m: ReadonlyMap<Id, DmMessageMeta>;
  constructor(m: ReadonlyMap<Id, DmMessageMeta> = new Map()) { this.#m = m; }
  get size(): number { return this.#m.size; }
  get(id: Id): DmMessageMeta | undefined { return this.#m.get(id); }
  has(id: Id): boolean { return this.#m.has(id); }
  com(id: Id, meta: DmMessageMeta): DmMessagesEmMemoria { return new DmMessagesEmMemoria(new Map(this.#m).set(id, meta)); }
  entries(): IterableIterator<[Id, DmMessageMeta]> { return this.#m.entries(); }
}

export type DmSideState = {
  readonly identityKey: Buffer;
  /**
   * §31.7.2 — a chave do core daquele lado, fixada por RD-1 e **imutável** por RD-6. Ausente
   * enquanto o `dm.hello` daquele lado não tiver sido interpretado.
   */
  coreKey?: Buffer;
  displayName: string;
  avatarColor: number;
  /** §31.7.5 (emenda de 2026-12-08) — cor livre `0x00RRGGBB`; ausente, vale `avatarColor`. */
  avatarRgb?: number;
  /**
   * O id da foto (`dmAvatarImageId`). Os bytes vão só para `dm_participants.avatar_image`;
   * o snapshot e o corte não carregam 16 KiB por lado.
   */
  avatarImageId?: string;
  /** Registros **interpretados** daquele lado, em qualquer desfecho (§31.7.3, estágio final). */
  length: number;
  lastAuthorSeq: number;
  /** RD-4 — `ack` já clampado, não decrescente. */
  lastAck: number;
  /** RD-5 — `ts` já clampado, não decrescente. */
  lastTs: number;
  /** RD-1 — gênese fora da forma. **Absorvente, POR LADO**: o outro lado segue legível. */
  invalid: boolean;
  /**
   * RD-11 — o core de blobs de DM daquele lado: o **primeiro** anexo do lado o vincula, e
   * todo anexo posterior daquele lado precisa repetir a mesma chave (§31.7.4, emenda de
   * 2026-11-30, B66).
   *
   * É a forma verificável da regra. `dmBlobsSeed` (§31.3) só é derivável por quem tem o
   * `identitySeed`, e nada declara a chave resultante no fio; conferir só o próprio lado
   * tornaria a regra assimétrica e as duas réplicas divergiriam, contra §31.1. O que o primeiro
   * anexo ainda pode fazer — apontar para um core arbitrário — fecha no transporte, não aqui:
   * anexo de conversa não é anunciado nem procurado na DHT (§31.14), então a chave arbitrária
   * vira, no máximo, um download que não acontece.
   */
  blobsCoreKey?: Buffer;
  /**
   * RD-5 / §31.6 — os `ts` já clampados dos registros deste lado, por índice, a partir de
   * `tsWindowBase`.
   *
   * **Acréscimo ao schema de §31.7.2, sem segunda leitura possível.** `clockSkewed` é
   * definido como "`ts` menor que o `ts` do registro mais recente que ele reconhece por
   * `ack`" — o registro do **outro** lado no índice `ack − 1`. `lastTs` não serve: ele é o
   * `ts` do último registro interpretado daquele lado, que na ordem canônica pode estar num
   * índice **maior** que `ack − 1`, e usá-lo marcaria `clockSkewed` onde não há impossibilidade
   * causal nenhuma.
   *
   * A janela é limitada: as consultas vêm dos `ack` do outro lado, que são não decrescentes
   * por RD-4, então tudo abaixo de `ack − 1` é podado. Na ordem canônica a consulta nunca recua mais do que o
   * outro lado escreveu sem que este lesse: guardam-se os últimos `DM_TS_WINDOW`, e além disso nada se marca.
   */
  tsWindow: readonly number[];
  /** O índice a que `tsWindow[0]` corresponde. */
  tsWindowBase: number;
};

export type DmState = {
  /** §31.2, hex64. */
  readonly conversationId: string;
  /** Os mesmos 32 bytes — material de comparação do estágio 2 e de `dmEntityId` (§31.4). */
  readonly conversationKey: Buffer;
  /** §31.7.2 — `−1` antes do primeiro registro. */
  interpretedOrdSum: number;
  dmVersionSeen: number;
  /** §31.4 — versão ou `kind` desconhecido nesta conversa; bloqueia escrita local nela. */
  partialInterpretation: boolean;
  /**
   * §31.16.2 — o **conteúdo** de `dm.partialInterpretation`: os `kind` e as versões que esta
   * conversa viu e não soube interpretar, ordenados e limitados a `DM_MAX_UNKNOWN_TAGS`.
   * Diagnóstico, nunca fluxo de controle — quem bloqueia a escrita é o booleano acima.
   */
  unknownKinds: readonly number[];
  unknownVersions: readonly number[];
  sides: { readonly lo: DmSideState; readonly hi: DmSideState };
  messages: DmMessages;
};

function emptySide(identityKey: Buffer): DmSideState {
  return {
    identityKey,
    displayName: '',
    avatarColor: 0,
    length: 0,
    lastAuthorSeq: 0,
    lastAck: 0,
    lastTs: 0,
    invalid: false,
    tsWindow: [],
    tsWindowBase: 0,
  };
}

/**
 * §31.7.2 — `interpretedOrdSum = −1` antes do primeiro registro.
 *
 * `lo` e `hi` são as duas chaves de identidade **já ordenadas por byte** (§31.2). Quem chama
 * usa `dmCodec.dmPairOrder`; passar fora de ordem faria as coordenadas de §31.6 dependerem de
 * quem lê, que é exatamente o que a ordenação existe para impedir.
 */
export function emptyDmState(
  conversationKey: Buffer,
  loKey: Buffer,
  hiKey: Buffer,
  conversationId?: string,
): DmState {
  return {
    conversationId: conversationId ?? conversationKey.toString('hex'),
    conversationKey,
    interpretedOrdSum: -1,
    dmVersionSeen: 0,
    partialInterpretation: false,
    unknownKinds: [],
    unknownVersions: [],
    sides: { lo: emptySide(loKey), hi: emptySide(hiKey) },
    messages: new DmMessagesEmMemoria(),
  };
}

// ─── Copy-on-write ──────────────────────────────────────────────────────────────────────

type DmScalar = 'interpretedOrdSum' | 'dmVersionSeen' | 'partialInterpretation';

/**
 * Rascunho do próximo `DmState`. Um lado só é clonado quando ele muda; o resto continua sendo o objeto de `prev`.
 *
 * `finish()` devolve `prev` **por identidade** quando nada mudou, o que dá ao teste de
 * determinismo do merge a mesma verificação barata que §28.4 já usa para o `fold`.
 */
export class DmDraft {
  readonly prev: DmState;
  #s: DmState;
  #sideCloned = new Set<DmOrigin>();
  #dirty = false;

  constructor(prev: DmState) {
    this.prev = prev;
    this.#s = { ...prev };
  }

  get state(): DmState {
    return this.#s;
  }

  /** Daqui em diante, a mensagem é assim. */
  message(id: Id, meta: DmMessageMeta): void {
    this.#s.messages = this.#s.messages.com(id, meta);
    this.#dirty = true;
  }

  /** O lado, já clonado para escrita. */
  side(o: DmOrigin): DmSideState {
    if (!this.#sideCloned.has(o)) {
      this.#s.sides = { ...this.#s.sides, [o]: { ...this.#s.sides[o] } };
      this.#sideCloned.add(o);
      this.#dirty = true;
    }
    return this.#s.sides[o];
  }

  /**
   * §31.16.2 — registra um `kind`/versão que esta conversa não soube interpretar. Devolve
   * `true` só quando a lista **mudou**: repetir o mesmo `kind` a cada registro de um lote
   * viraria um evento por registro, e o evento é sinal de degradação, não de tráfego. Acima
   * de `DM_MAX_UNKNOWN_TAGS` a lista para de crescer (ver `constants.ts`).
   */
  addUnknown(qual: 'unknownKinds' | 'unknownVersions', n: number): boolean {
    const atual = this.#s[qual];
    if (atual.includes(n) || atual.length >= DM_MAX_UNKNOWN_TAGS) return false;
    this.#s[qual] = [...atual, n].sort((a, b) => a - b);
    this.#dirty = true;
    return true;
  }

  setScalar<K extends DmScalar>(k: K, v: DmState[K]): void {
    if (this.#s[k] === v) return;
    this.#s[k] = v;
    this.#dirty = true;
  }

  /** Força a materialização de `next` mesmo quando o conteúdo não mudou. */
  touch(): void {
    this.#dirty = true;
  }

  finish(): DmState {
    return this.#dirty ? this.#s : this.prev;
  }
}

/** Lista vazia congelada — o desfecho sem efeitos não aloca. */
export const SEM_EFEITOS: readonly DmEffect[] = Object.freeze([]);
