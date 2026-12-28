/**
 * A tela da conversa direta contra um núcleo de mentira que atende quando quer. Quem escreve, quem lê, o que chega do
 * outro lado e o que falha saem em ordem sorteada; pedidos, respostas e avisos andam em fila, como na porta de verdade.
 *
 * No fim de cada caminho o que está na tela é o fim da conversa, seguido, com o que cada mensagem diz agora.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const porta = vi.hoisted(() => ({
  pede: null as null | ((cmd: string, arg: unknown) => Promise<unknown>),
  ouvintes: new Map<string, (d: unknown) => void>(),
}));
vi.mock("../../ipc/api", () => ({
  api: new Proxy({}, { get: (_, cmd: string) => (arg: unknown) => porta.pede!(cmd, arg) }),
  cliente: { subscribe: (topico: string, fn: (d: unknown) => void) => void porta.ouvintes.set(topico, fn) },
}));
vi.mock("../dmVoz", () => ({ desligar: async () => {} }));
vi.mock("../sons", () => ({ notificarConversa: () => {} }));

import type { DmMessageDto } from "../../ipc/dto";
import { compararMensagens } from "../../features/dm/dmRegras";
import { useDmStore } from "../../store/dmStore";
import {
  abrirConversa,
  apagarMensagem,
  assinarDm,
  carregarAnteriores,
  editarMensagem,
  enviarMensagem,
  marcarConversaLida,
  reagir,
  resyncDm,
} from "../dm";

const CONVERSA = "c1";
const EU = "aa";
const ELA = "bb";

function sorteio(semente: number) {
  let s = semente >>> 0;
  const n = (ate: number): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * ate);
  };
  return { n, vez: (porCento: number) => n(100) < porCento, um: <T,>(de: readonly T[]): T => de[n(de.length)]! };
}
type Sorteio = ReturnType<typeof sorteio>;

interface Registro {
  readonly autor: string;
  readonly seq: number;
  readonly ack: number;
  readonly faz: "mensagem" | "edita" | "apaga" | "reage";
  /** A própria mensagem, ou a que este registro muda. */
  readonly id: string;
  readonly texto?: string;
  readonly responde?: string | undefined;
}
const lugar = (r: Registro): number => r.seq + r.ack;
const comCodigo = (code: string) => Object.assign(new Error(code), { code });

/** O que o núcleo sabe da conversa: dois registros, um de cada pessoa, na ordem de §31.6. */
class Nucleo {
  readonly meus: Registro[] = [];
  readonly dela: Registro[] = [];
  /** Quantos dela já chegaram aqui, e quantos meus já chegaram lá. */
  chegaram = 0;
  recebeu = 0;
  lido = 0;
  readonly atrasadas: string[] = [];
  /** Da porta: o que vai para o núcleo e o que volta, cada um na sua fila. */
  readonly pedidos: Array<() => void> = [];
  readonly entregas: Array<() => void> = [];
  /** Quem ainda espera resposta. */
  readonly #esperam = new Set<(erro: Error) => void>();
  /** Quantas consultas de mensagem em cem não voltam, e se alguma não voltou. */
  falha = 0;
  falhou = false;

  private readonly s: Sorteio;
  constructor(s: Sorteio) {
    this.s = s;
  }

  conversa(): Registro[] {
    return [...this.meus, ...this.dela.slice(0, this.chegaram)].sort(
      (a, b) => lugar(a) - lugar(b) || (a.autor < b.autor ? -1 : 1),
    );
  }

  mensagens(): DmMessageDto[] {
    const por = new Map<string, DmMessageDto>();
    const responde = new Map<string, string>();
    const pessoa = (key: string) => ({ key, displayName: key, handle: `@${key}`, avatarColor: 0 });
    for (const r of this.conversa()) {
      const alvo = por.get(r.id);
      if (r.faz === "mensagem") {
        if (r.responde !== undefined) responde.set(r.id, r.responde);
        por.set(r.id, {
          id: r.id,
          ordSum: lugar(r),
          authorSeq: r.seq,
          conversationId: CONVERSA,
          author: pessoa(r.autor),
          content: r.texto!,
          ts: r.seq,
          clockSkewed: false,
          ackAhead: false,
          reactions: [],
          deleted: false,
        });
      } else if (alvo !== undefined && !alvo.deleted) {
        if (r.faz === "edita") por.set(r.id, { ...alvo, content: r.texto!, editedAt: r.seq });
        else if (r.faz === "apaga") por.set(r.id, { ...alvo, content: null, deleted: true, reactions: [] });
        else {
          const reactors = [...(alvo.reactions[0]?.reactors ?? []), pessoa(r.autor)];
          por.set(r.id, { ...alvo, reactions: [{ emoji: "👍", count: reactors.length, mine: reactors.some((p) => p.key === EU), reactors }] });
        }
      }
    }
    return [...por.values()].map((m) => {
      const citada = por.get(responde.get(m.id) ?? "");
      return citada === undefined || m.deleted
        ? m
        : { ...m, replyTo: { messageId: citada.id, author: citada.author, excerpt: citada.content, deleted: citada.deleted } };
    });
  }

  entregue(): number {
    return this.dela[this.chegaram - 1]?.ack ?? 0;
  }

  /** Grava e avisa, como `DmProjector`: um lote de avisos por gravação, só do que é novo. */
  grava(muda: () => void): void {
    const tinha = this.conversa();
    const antes = this.mensagens();
    const entregue = this.entregue();
    muda();
    const conversa = this.conversa();
    const depois = this.mensagens();
    const avisos: Array<[string, Record<string, unknown>]> = [];
    const eram = new Map(antes.map((m) => [m.id, m]));
    const novas = depois.filter((m) => !eram.has(m.id));
    if (novas.length > 0) {
      const hasIncoming = novas.some((m) => m.author.key === ELA);
      avisos.push(["dm.appended", { fromOrdSum: novas[0]!.ordSum, toOrdSum: novas.at(-1)!.ordSum, hasIncoming }]);
    }
    for (const m of depois) {
      const era = eram.get(m.id);
      if (era === undefined) continue;
      const texto = era.content !== m.content;
      if (!texto && era.reactions[0]?.count === m.reactions[0]?.count) continue;
      avisos.push(["dm.messageUpdated", { messageId: m.id, fields: [texto ? "content" : "reactions"] }]);
    }
    const noMeio = conversa.findIndex((r) => !tinha.includes(r));
    const ultima = tinha.at(-1);
    if (noMeio >= 0 && ultima !== undefined && noMeio < conversa.indexOf(ultima)) {
      avisos.push(["dm.reordered", { fromOrdSum: lugar(conversa[noMeio]!) }]);
    }
    const ultimaVelha = depois.findLastIndex((m) => eram.has(m.id));
    const atrasadas = depois.slice(0, Math.max(0, ultimaVelha)).filter((m) => !eram.has(m.id) && m.author.key === ELA);
    if (atrasadas.length > 0) {
      this.atrasadas.push(...atrasadas.map((m) => m.id));
      avisos.push(["dm.late", { messageIds: atrasadas.map((m) => m.id) }]);
    }
    if (this.entregue() > entregue) avisos.push(["dm.delivered", { deliveredUpTo: this.entregue() }]);
    if (novas.length > 0) avisos.push(["dm.unreadChanged", {}]);
    // A ordem dos avisos de uma gravação não pode importar.
    while (avisos.length > 0) {
      const [[topico, d]] = avisos.splice(this.s.n(avisos.length), 1) as [[string, Record<string, unknown>]];
      this.entregas.push(() => porta.ouvintes.get(topico)?.({ conversationId: CONVERSA, ...d }));
    }
  }

  minha(id: string): Registro {
    return { autor: EU, seq: this.meus.length + 1, ack: this.chegaram, faz: "mensagem", id, texto: id };
  }
  escrevo(r: Pick<Registro, "faz" | "id" | "texto" | "responde">): void {
    this.grava(() => this.meus.push({ ...this.minha(r.id), ...r }));
  }
  escrevoMuitas(quantas: number): void {
    this.grava(() => {
      for (let i = 0; i < quantas; i += 1) this.meus.push(this.minha(`a${this.meus.length + 1}`));
    });
  }
  elaEscreve(): void {
    const seq = this.dela.length + 1;
    const visiveis = [...this.dela, ...this.meus.slice(0, this.recebeu)].filter((r) => r.faz === "mensagem");
    const suas = this.dela.filter((r) => r.faz === "mensagem");
    const sorte = this.s.n(100);
    const faz = sorte < 70 || suas.length === 0 ? "mensagem" : sorte < 80 ? "edita" : sorte < 88 ? "apaga" : "reage";
    const base = { autor: ELA, seq, ack: this.recebeu };
    if (faz === "mensagem") {
      const responde = visiveis.length > 0 && this.s.vez(25) ? this.s.um(visiveis).id : undefined;
      this.dela.push({ ...base, faz, id: `b${seq}`, texto: `b${seq}`, responde });
    } else if (faz === "reage") {
      const alvo = this.s.um(visiveis).id;
      const ja = this.dela.some((r) => r.faz === "reage" && r.id === alvo);
      this.dela.push(ja ? { ...base, faz: "mensagem", id: `b${seq}`, texto: `b${seq}` } : { ...base, faz, id: alvo });
    } else {
      this.dela.push({ ...base, faz, id: this.s.um(suas).id, texto: `mudou em ${seq}` });
    }
  }
  chegaDela(quantas: number): void {
    const ate = Math.min(this.dela.length, this.chegaram + quantas);
    if (ate > this.chegaram) this.grava(() => (this.chegaram = ate));
  }

  pede(cmd: string, arg: Record<string, unknown>): Promise<unknown> {
    return new Promise((ok, recusa) => {
      this.#esperam.add(recusa);
      const responde = (fn: () => void) => this.entregas.push(() => (this.#esperam.delete(recusa), fn()));
      this.pedidos.push(() => {
        if (cmd.startsWith("dmMessage") && this.s.vez(this.falha)) {
          this.falhou = true;
          return responde(() => recusa(comCodigo("E_TIMEOUT")));
        }
        const r = this.atende(cmd, arg);
        responde(() => ok(r));
      });
    });
  }

  /** O processo do núcleo morreu: o que estava na porta se perde, avisos inclusive, e outro começa do mesmo disco. */
  reinicia(): void {
    this.pedidos.length = 0;
    this.entregas.length = 0;
    for (const recusa of this.#esperam) recusa(comCodigo("E_CORE_RESTARTED"));
    this.#esperam.clear();
    resyncDm({ tipo: "epoch" } as never);
  }

  private atende(cmd: string, a: Record<string, unknown>): unknown {
    const messageId = a?.["messageId"] as string;
    switch (cmd) {
      case "dmMessages": {
        const todas = this.mensagens();
        const [ordSum, key, id] = ((a["cursor"] as string | undefined) ?? "").split("/");
        const cursor = id === undefined ? null : ({ ordSum: Number(ordSum), author: { key }, id } as DmMessageDto);
        const antes = cursor === null ? todas : todas.filter((m) => compararMensagens(m, cursor) < 0);
        const messages = antes.slice(-(a["limit"] as number));
        const [m] = messages;
        const hasMore = antes.length > messages.length;
        return {
          messages,
          hasMore,
          ...(hasMore ? { nextCursor: `${m!.ordSum}/${m!.author.key}/${m!.id}` } : {}),
          sync: "synced",
          readUpTo: this.lido,
          deliveredUpTo: this.entregue(),
        };
      }
      case "dmMessage":
        return this.mensagens().find((m) => m.id === messageId) ?? null;
      case "dmConversations": {
        const count = this.mensagens().filter((m) => m.author.key === ELA && !m.deleted && m.authorSeq > this.lido).length;
        return { conversations: [{ conversationId: CONVERSA, peer: { key: ELA }, state: "accepted", sync: "synced", unread: { count } }] };
      }
      case "dmMarkRead":
        this.lido = Math.max(this.lido, ...this.mensagens().filter((m) => m.author.key === ELA).map((m) => m.authorSeq));
        return {};
      case "dmSend": {
        const id = `a${this.meus.length + 1}`;
        this.escrevo({ faz: "mensagem", id, texto: id, responde: a["replyToId"] as string | undefined });
        return { messageId: id };
      }
      case "dmEdit":
        this.escrevo({ faz: "edita", id: messageId, texto: a["content"] as string });
        return {};
      case "dmDelete":
        this.escrevo({ faz: "apaga", id: messageId });
        return {};
      case "dmReact": {
        const jaReagi = this.meus.some((r) => r.faz === "reage" && r.id === messageId);
        if (!jaReagi) this.escrevo({ faz: "reage", id: messageId });
        return {};
      }
      default:
        return {};
    }
  }
}

/** Deixa correr tudo o que a última entrega acordou. */
const { port1, port2 } = new MessageChannel();
const assenta = (): Promise<void> =>
  new Promise((f) => {
    port1.onmessage = () => f();
    port2.postMessage(0);
  });
afterAll(() => port1.close());
const naTela = () => useDmStore.getState().porConversa[CONVERSA];

/** Um caminho inteiro, conferido a cada vez que tudo se assenta. */
async function caminho(semente: number, passos: number): Promise<void> {
  const s = sorteio(semente);
  const n = new Nucleo(s);
  porta.pede = (cmd, arg) => n.pede(cmd, (arg ?? {}) as Record<string, unknown>);

  // A conversa que já existia, escrita pelas duas.
  for (let i = s.um([0, 3, 40, 130, 260]); i > 0; i -= 1) {
    if (s.vez(50)) n.meus.push(n.minha(`a${n.meus.length + 1}`));
    else n.elaEscreve();
    if (s.vez(70)) n.chegaram = n.dela.length;
    if (s.vez(70)) n.recebeu = n.meus.length;
  }

  const atende = () => n.pedidos.shift()?.();
  const recebe = async () => {
    n.entregas.shift()?.();
    await assenta();
  };
  const esvazia = async () => {
    while (n.pedidos.length + n.entregas.length > 0) {
      atende();
      await recebe();
    }
  };
  const minhas = () => (naTela()?.mensagens ?? []).filter((m) => m.author.key === EU && !m.deleted);

  /** Com tudo entregue, a tela diz o que o núcleo diz. Só quem está fora, ou viu algo falhar, precisa voltar. */
  async function confere() {
    n.falha = 0;
    await esvazia();
    if (useDmStore.getState().ativa !== CONVERSA || n.falhou) {
      n.falhou = false;
      void abrirConversa(CONVERSA);
      await esvazia();
    }
    const conversa = n.mensagens();
    const { mensagens, temMais } = naTela()!;
    expect(mensagens).toEqual(mensagens.length === 0 ? conversa : conversa.slice(-mensagens.length));
    expect(temMais).toBe(mensagens.length < conversa.length);
    expect(useDmStore.getState().entregueAte[CONVERSA]).toBe(n.entregue());
    if (!reiniciou) expect(new Set(useDmStore.getState().atrasadas[CONVERSA])).toEqual(new Set(n.atrasadas));
  }
  let reiniciou = false;

  let primeira: DmMessageDto | undefined;
  for (let i = 0; i < passos; i += 1) {
    const sorte = s.n(1000);
    if (sorte < 280) atende();
    else if (sorte < 580) await recebe();
    else if (sorte < 640) for (let k = 1 + s.n(s.vez(15) ? 90 : 3); k > 0; k -= 1) n.elaEscreve();
    else if (sorte < 660) n.escrevoMuitas(1 + s.n(s.vez(30) ? 90 : 3));
    else if (sorte < 730) n.chegaDela(1 + s.n(s.vez(30) ? 200 : 3));
    else if (sorte < 760) n.recebeu = n.meus.length;
    else if (sorte < 785) void abrirConversa(CONVERSA);
    else if (sorte < 795) useDmStore.getState().setAtiva(null);
    else if (sorte < 865) void carregarAnteriores(CONVERSA);
    else if (sorte < 885) marcarConversaLida(CONVERSA);
    else if (sorte < 888) {
      reiniciou = true;
      n.reinicia();
    } else if (sorte < 925) await confere();
    else {
      const alvo = minhas().at(s.n(minhas().length));
      if (sorte < 950 || alvo === undefined) void enviarMensagem(CONVERSA, "oi", undefined, s.vez(20) ? naTela()?.mensagens.at(-1)?.id : undefined);
      else if (sorte < 970) void editarMensagem(CONVERSA, alvo.id, `mudei em ${i}`);
      else if (sorte < 985) void apagarMensagem(CONVERSA, alvo.id);
      else void reagir(CONVERSA, alvo.id, "👍", true);
    }
    await assenta();
    confereASequencia(primeira);
    primeira = naTela()?.mensagens[0] ?? primeira;
    // Um mau momento dura alguns passos.
    if (s.vez(3)) n.falha = 60;
    else if (s.vez(15)) n.falha = 0;
  }

  await confere();
  // A marca de leitura vem com a página: relida agora, ela é a do núcleo.
  void abrirConversa(CONVERSA);
  await esvazia();
  expect(useDmStore.getState().leuAte[CONVERSA]).toBe(n.lido);
  // Rolar até o começo traz o resto, sem repetir e sem pular nada.
  while (naTela()!.temMais) {
    void carregarAnteriores(CONVERSA);
    await esvazia();
  }
  expect(naTela()!.mensagens).toEqual(n.mensagens());
}

/** Vale a qualquer momento: nada repetido, nada fora do lugar, e o que se carregou rolando não some. */
function confereASequencia(primeira: DmMessageDto | undefined): void {
  const mensagens = naTela()?.mensagens ?? [];
  if (primeira !== undefined && compararMensagens(mensagens[0]!, primeira) > 0) throw new Error(`sumiu o que vinha antes de ${mensagens[0]!.id}`);
  for (let i = 1; i < mensagens.length; i += 1) {
    if (compararMensagens(mensagens[i - 1]!, mensagens[i]!) >= 0) throw new Error(`fora de ordem em ${mensagens[i]!.id}`);
  }
}

beforeEach(() => {
  useDmStore.setState({
    conversas: [],
    detalhe: null,
    ativa: null,
    ultima: null,
    porConversa: {},
    falhouAoCarregar: {},
    digitando: {},
    leuAte: {},
    entregueAte: {},
    atrasadas: {},
  });
  assinarDm();
});

describe("caminhos sorteados: o que está na tela é o fim da conversa, seguido e com o conteúdo de agora", () => {
  const primeira = Number(import.meta.env["VITE_SEMENTE"] ?? 1);
  const quantas = Number(import.meta.env["VITE_CAMINHOS"] ?? 40);
  for (let semente = primeira; semente < primeira + quantas; semente += 1) {
    it(`semente ${String(semente)}`, () => caminho(semente, 400));
  }
});
