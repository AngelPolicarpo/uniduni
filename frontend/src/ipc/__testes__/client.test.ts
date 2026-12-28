/**
 * O cliente de IPC-R contra o contrato de §15.1 e o procedimento de §15.2.
 *
 * O que se testa aqui é justamente o que nenhum olho pega numa tela: o descarte por epoch, a
 * reassinatura depois do crash, o `evAck` que destrava o fluxo e a promessa de que **nada** é
 * reenviado sozinho. A porta é um duplo — o contrato é o quadro, e o quadro é serializável.
 */

import { describe, expect, it, vi } from "vitest";
import { IpcClient, TIMEOUT_PADRAO_MS } from "../client";
import { IpcCommandError, type FrameFromCore, type FrameToCore, type RendererPort } from "../frames";

/** Duplo da porta: guarda o que saiu e injeta o que entra, sem assincronia escondida. */
class PortaFalsa implements RendererPort {
  readonly enviados: FrameToCore[] = [];
  #listener: ((ev: { data: unknown }) => void) | null = null;
  iniciada = false;

  postMessage(frame: FrameToCore): void {
    this.enviados.push(frame);
  }

  addEventListener(_tipo: "message", listener: (ev: { data: unknown }) => void): void {
    this.#listener = listener;
  }

  start(): void {
    this.iniciada = true;
  }

  /** Simula o núcleo mandando um quadro. */
  entregar(frame: FrameFromCore): void {
    this.#listener?.({ data: frame });
  }

  do<T extends FrameToCore["t"]>(t: T): Array<Extract<FrameToCore, { t: T }>> {
    return this.enviados.filter((f) => f.t === t) as Array<Extract<FrameToCore, { t: T }>>;
  }
}

function hello(epoch: number): FrameFromCore {
  return { t: "hello", epoch, coreVersion: "teste", opVersion: 2, schemaVersion: 3 };
}

/** Cliente já conectado e com o epoch fixado pelo `hello`, que é o estado normal. */
function ligado(epoch = 1): { cliente: IpcClient; porta: PortaFalsa } {
  const cliente = new IpcClient();
  const porta = new PortaFalsa();
  cliente.attach(porta);
  porta.entregar(hello(epoch));
  return { cliente, porta };
}

describe("aperto de mão (§15.1)", () => {
  it("o `hello` fixa o epoch e a porta é iniciada por quem escuta", () => {
    const { cliente, porta } = ligado(7);
    expect(cliente.epoch).toBe(7);
    expect(porta.iniciada).toBe(true);
  });

  it("`waitForHello` resolve com o que o núcleo declarou", async () => {
    const cliente = new IpcClient();
    const porta = new PortaFalsa();
    cliente.attach(porta);
    const promessa = cliente.waitForHello(1000);
    porta.entregar(hello(1));
    await expect(promessa).resolves.toMatchObject({ coreVersion: "teste", opVersion: 2 });
  });

  it("assinatura declarada antes da porta existir sai no primeiro `hello`", () => {
    const cliente = new IpcClient();
    cliente.subscribe("messages.appended", () => {});
    const porta = new PortaFalsa();
    cliente.attach(porta);
    expect(porta.do("sub")).toHaveLength(0);
    porta.entregar(hello(1));
    expect(porta.do("sub")).toHaveLength(1);
  });
});

describe("requests (§15.1 r. 1, r. 6; §15.2)", () => {
  it("o `req` carrega o epoch corrente e o `authToken` quando há", () => {
    const { cliente, porta } = ligado(3);
    void cliente.request("community.end", { communityId: "c1" }, "tok");
    const [req] = porta.do("req");
    expect(req).toMatchObject({ epoch: 3, cmd: "community.end", authToken: "tok" });
  });

  it("sem token, o campo fica AUSENTE — não `undefined` no fio", () => {
    const { cliente, porta } = ligado();
    void cliente.request("query.communities");
    expect("authToken" in porta.do("req")[0]!).toBe(false);
  });

  it("`data: null` chega como `null` — §15.6 tem resultado cujo tipo é `X | null`", async () => {
    const { cliente, porta } = ligado();
    const p = cliente.request("query.identity");
    const id = porta.do("req")[0]!.id;
    porta.entregar({ t: "res", epoch: 1, id, ok: true, data: null });
    // O defeito que isto fixa: `null` virava `{}`, que é objeto e portanto verdadeiro.
    // A rota `/` abria o shell para uma identidade inexistente e o renderer morria no
    // `Avatar` com `displayName` `undefined` — janela preta, sem erro visível.
    await expect(p).resolves.toBeNull();
  });

  it("`data` AUSENTE continua sendo `{}` — é o comando que não devolve nada", async () => {
    const { cliente, porta } = ligado();
    const p = cliente.request("channel.markRead");
    const id = porta.do("req")[0]!.id;
    porta.entregar({ t: "res", epoch: 1, id, ok: true });
    await expect(p).resolves.toEqual({});
  });

  it("o erro chega com `code` e `field` preservados, que é o que a UI mostra no campo", async () => {
    const { cliente, porta } = ligado();
    const p = cliente.request("identity.create", {});
    porta.entregar({
      t: "res",
      epoch: 1,
      id: porta.do("req")[0]!.id,
      ok: false,
      err: { code: "E_VALIDATION", message: "nome vazio", field: "displayName" },
    });
    await expect(p).rejects.toMatchObject({ code: "E_VALIDATION", field: "displayName" });
  });

  it("resposta de OUTRO epoch é descartada sem resposta — é o que impede o núcleo morto de ser aplicado", async () => {
    vi.useFakeTimers();
    try {
      const { cliente, porta } = ligado(2);
      const p = cliente.request("query.communities");
      const rejeitada = expect(p).rejects.toMatchObject({ code: "E_TIMEOUT" });
      porta.entregar({ t: "res", epoch: 1, id: porta.do("req")[0]!.id, ok: true, data: ["fantasma"] });
      await vi.advanceTimersByTimeAsync(TIMEOUT_PADRAO_MS + 1);
      await rejeitada;
    } finally {
      vi.useRealTimers();
    }
  });

  it("o timeout é o do comando, e o handle não sobrevive à resposta", async () => {
    vi.useFakeTimers();
    try {
      const { cliente, porta } = ligado();
      const p = cliente.request("community.update", {}, undefined, 30_000);
      await vi.advanceTimersByTimeAsync(TIMEOUT_PADRAO_MS + 1);
      porta.entregar({ t: "res", epoch: 1, id: porta.do("req")[0]!.id, ok: true, data: { seq: 9 } });
      await expect(p).resolves.toEqual({ seq: 9 });
      // Nenhum timer pendente: o `advance` seguinte não teria a quem rejeitar.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sem porta, a chamada recusa em vez de ficar pendurada", async () => {
    await expect(new IpcClient().request("query.communities")).rejects.toMatchObject({ code: "E_NO_PORT" });
  });

  it("com a porta e sem o `hello`, nada vai por ela: ninguém a ouve ainda, e o pedido se perderia", async () => {
    const cliente = new IpcClient();
    const porta = new PortaFalsa();
    cliente.attach(porta);
    expect(cliente.conectado).toBe(false);
    await expect(cliente.request("identity.create")).rejects.toMatchObject({ code: "E_NO_PORT" });
    cliente.subscribe("messages.appended", () => {});
    expect(porta.enviados).toEqual([]);
    porta.entregar(hello(1));
    expect(cliente.conectado).toBe(true);
    void cliente.request("identity.create");
    expect(porta.enviados.map((f) => f.t)).toEqual(["sub", "req"]);
  });

  it("depois de uma queda é igual: a porta nova só vale com o `hello` dela, e a antiga se cala", async () => {
    const { cliente, porta } = ligado(1);
    cliente.handleCoreEpoch(2);
    const nova = new PortaFalsa();
    cliente.attach(nova);
    await expect(cliente.request("core.status")).rejects.toMatchObject({ code: "E_NO_PORT" });
    // O `hello` que sobrou no caminho da porta antiga não diz nada da nova.
    porta.entregar(hello(2));
    expect(cliente.conectado).toBe(false);
    nova.entregar(hello(2));
    expect(cliente.conectado).toBe(true);
    // A porta que chega antes do aviso do reinício também começa sem ninguém a ouvir.
    const outra = new PortaFalsa();
    cliente.attach(outra);
    expect(cliente.conectado).toBe(false);
    expect([porta.do("req").length, nova.do("req").length]).toEqual([0, 0]);
  });
});

describe("assinaturas e fluxo (§15.1 r. 2, r. 3, r. 5)", () => {
  it("o evento chega ao handler e o `evAck` volta — é o único backpressure que a API dá", () => {
    const { cliente, porta } = ligado();
    const vistos: unknown[] = [];
    cliente.subscribe("messages.appended", (d) => vistos.push(d), { channelId: "ch1" });
    const sub = porta.do("sub")[0]!;
    expect(sub.filter).toEqual({ channelId: "ch1" });
    porta.entregar({ t: "subOk", epoch: 1, id: sub.id, subId: 42 });
    porta.entregar({ t: "ev", epoch: 1, subId: 42, evSeq: 1, topic: "messages.appended", data: { toSeq: 5 } });
    expect(vistos).toEqual([{ toSeq: 5 }]);
    expect(porta.do("evAck")).toContainEqual({ t: "evAck", epoch: 1, subId: 42, evSeq: 1 });
  });

  it("`evStale` confirma o último `evSeq` E pede resync — as duas obrigações da regra 5", () => {
    const { cliente, porta } = ligado();
    const motivos: unknown[] = [];
    cliente.onResync((m) => motivos.push(m));
    cliente.subscribe("messages.appended", () => {});
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 7 });
    porta.entregar({ t: "evStale", epoch: 1, subId: 7, fromSeq: 10, toSeq: 300, dropped: 44 });
    expect(porta.do("evAck")).toContainEqual({ t: "evAck", epoch: 1, subId: 7, evSeq: 300 });
    expect(motivos).toEqual([{ tipo: "stale", topic: "messages.appended", dropped: 44 }]);
  });

  it("o `unsub` usa o `subId` do NÚCLEO, nunca um número local", () => {
    const { cliente, porta } = ligado();
    const local = cliente.subscribe("typing.changed", () => {});
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 99 });
    cliente.unsubscribe(local);
    expect(porta.do("unsub")).toEqual([{ t: "unsub", epoch: 1, subId: 99 }]);
  });

  it("cancelar antes do `subOk` não inventa `subId`; o `subOk` atrasado é que cancela", () => {
    const { cliente, porta } = ligado();
    const local = cliente.subscribe("typing.changed", () => {});
    cliente.unsubscribe(local);
    expect(porta.do("unsub")).toHaveLength(0);
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 55 });
    expect(porta.do("unsub")).toEqual([{ t: "unsub", epoch: 1, subId: 55 }]);
  });

  it("`evSeq` repetido ou atrasado NÃO é despachado — e continua sendo confirmado", () => {
    const { cliente, porta } = ligado();
    const recebidos: unknown[] = [];
    cliente.subscribe("blob.progress", (d) => recebidos.push(d));
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 3 });

    porta.entregar({ t: "ev", epoch: 1, subId: 3, evSeq: 5, topic: "blob.progress", data: { p: 100 } });
    // O de 70 % chegou DEPOIS do de 100 %: aplicá-lo regrediria a barra de download.
    porta.entregar({ t: "ev", epoch: 1, subId: 3, evSeq: 4, topic: "blob.progress", data: { p: 70 } });

    expect(recebidos).toEqual([{ p: 100 }]);
    // Não confirmar o descartado deixaria a janela de §15.1 r. 4 cheia para sempre.
    expect(porta.do("evAck").map((f) => f.evSeq)).toEqual([5, 4]);
  });

  it("buraco na numeração é perda: pede resync sem esperar o `evStale`", () => {
    const { cliente, porta } = ligado();
    const motivos: unknown[] = [];
    cliente.onResync((m) => motivos.push(m));
    cliente.subscribe("members.changed", () => {});
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 8 });

    porta.entregar({ t: "ev", epoch: 1, subId: 8, evSeq: 1, topic: "members.changed", data: {} });
    porta.entregar({ t: "ev", epoch: 1, subId: 8, evSeq: 4, topic: "members.changed", data: {} });

    expect(motivos).toEqual([{ tipo: "stale", topic: "members.changed", dropped: 2 }]);
  });

  it("buraco na estreia (evSeq > 1 no primeiro evento) é perda: pede resync", () => {
    const { cliente, porta } = ligado();
    const motivos: unknown[] = [];
    cliente.onResync((m) => motivos.push(m));
    cliente.subscribe("members.changed", () => {});
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 8 });

    // Primeiro evento já chega com evSeq = 3 (eventos 1 e 2 descartados pelo núcleo sob contrapressão)
    porta.entregar({ t: "ev", epoch: 1, subId: 8, evSeq: 3, topic: "members.changed", data: {} });

    expect(motivos).toEqual([{ tipo: "stale", topic: "members.changed", dropped: 2 }]);
  });

  it("depois de um `evStale`, a retomada não é lida como buraco novo", () => {
    const { cliente, porta } = ligado();
    const motivos: unknown[] = [];
    cliente.onResync((m) => motivos.push(m));
    cliente.subscribe("members.changed", () => {});
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 8 });
    porta.entregar({ t: "ev", epoch: 1, subId: 8, evSeq: 1, topic: "members.changed", data: {} });

    porta.entregar({ t: "evStale", epoch: 1, subId: 8, fromSeq: 2, toSeq: 40, dropped: 39 });
    porta.entregar({ t: "ev", epoch: 1, subId: 8, evSeq: 41, topic: "members.changed", data: {} });

    // Só o resync do `evStale`; a re-query dele já cobriu a faixa anunciada.
    expect(motivos).toEqual([{ tipo: "stale", topic: "members.changed", dropped: 39 }]);
  });

  it("evento de um `subId` desconhecido não derruba o cliente e ainda é confirmado", () => {
    const { cliente, porta } = ligado();
    cliente.subscribe("typing.changed", () => {});
    expect(() =>
      porta.entregar({ t: "ev", epoch: 1, subId: 1234, evSeq: 1, topic: "typing.changed", data: {} }),
    ).not.toThrow();
    expect(porta.do("evAck")).toHaveLength(1);
  });
});

describe("reinício do núcleo (§15.2 passo 4)", () => {
  it("4a — pendentes falham com E_CORE_RESTARTED e NADA é reenviado", async () => {
    const { cliente, porta } = ligado(1);
    const p1 = cliente.request("message.send", { content: "oi" });
    const p2 = cliente.request("query.communities");
    const reqsAntes = porta.do("req").length;

    cliente.handleCoreEpoch(2);

    await expect(p1).rejects.toBeInstanceOf(IpcCommandError);
    await expect(p1).rejects.toMatchObject({ code: "E_CORE_RESTARTED" });
    await expect(p2).rejects.toMatchObject({ code: "E_CORE_RESTARTED" });
    // A escrita está na outbox (§15.2 passo 5): reemitir aqui a duplicaria.
    expect(porta.do("req")).toHaveLength(reqsAntes);
  });

  it("4b/4c — as assinaturas são refeitas na porta NOVA, não na do núcleo morto", () => {
    const { cliente, porta } = ligado(1);
    const recebidos: unknown[] = [];
    cliente.subscribe("messages.appended", (d) => recebidos.push(d));
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 10 });

    // O main sabe do epoch novo no `exit`; a porta nova só existe depois do backoff.
    cliente.handleCoreEpoch(2);

    // Nada sai pela porta morta — mandar `sub` por ela era gastar o bump e ficar sem
    // assinatura nenhuma quando o núcleo novo chegasse.
    expect(porta.do("sub")).toHaveLength(1);
    expect(cliente.conectado).toBe(false);

    const nova = new PortaFalsa();
    cliente.attach(nova);
    nova.entregar(hello(2));

    const subs = nova.do("sub");
    expect(subs).toHaveLength(1);
    expect(subs[0]!.epoch).toBe(2);

    // O `subId` do núcleo morto não entrega mais nada, mesmo com o epoch novo.
    nova.entregar({ t: "ev", epoch: 2, subId: 10, evSeq: 1, topic: "messages.appended", data: { velho: true } });
    expect(recebidos).toEqual([]);

    nova.entregar({ t: "subOk", epoch: 2, id: subs[0]!.id, subId: 77 });
    nova.entregar({ t: "ev", epoch: 2, subId: 77, evSeq: 1, topic: "messages.appended", data: { novo: true } });
    expect(recebidos).toEqual([{ novo: true }]);
  });

  it("4e — o aviso do main põe a UI em reconexão NA HORA, sem esperar o núcleo novo", () => {
    const { cliente } = ligado(1);
    const quedas: number[] = [];
    const motivos: unknown[] = [];
    cliente.onDesconectado((e) => quedas.push(e));
    cliente.onResync((m) => motivos.push(m));

    cliente.handleCoreEpoch(4);

    expect(quedas).toEqual([4]);
    // O resync (4d) ainda não: não há núcleo do outro lado para responder à query.
    expect(motivos).toEqual([]);
  });

  it("4d — o resync sai quando a porta nova prova que existe núcleo", () => {
    const { cliente } = ligado(1);
    const motivos: unknown[] = [];
    cliente.onResync((m) => motivos.push(m));
    cliente.handleCoreEpoch(4);

    const nova = new PortaFalsa();
    cliente.attach(nova);
    nova.entregar(hello(4));

    expect(motivos).toEqual([{ tipo: "epoch", epoch: 4 }]);
  });

  it("sem porta viva, a request falha NA HORA em vez de esperar o timeout", async () => {
    const { cliente } = ligado(1);
    cliente.handleCoreEpoch(2);
    await expect(cliente.request("core.status")).rejects.toMatchObject({ code: "E_NO_PORT" });
  });

  it("o mesmo epoch avisado duas vezes não refaz duas vezes", () => {
    const { cliente } = ligado(1);
    const motivos: unknown[] = [];
    cliente.onResync((m) => motivos.push(m));
    cliente.handleCoreEpoch(2);
    cliente.handleCoreEpoch(2);

    // O main manda `core-epoch` e o núcleo novo manda `hello`: os dois chegam, e quem
    // religa é o segundo — uma vez só.
    const nova = new PortaFalsa();
    cliente.attach(nova);
    nova.entregar(hello(2));
    nova.entregar(hello(2));
    expect(motivos).toHaveLength(1);
  });

  it("o `hello` do núcleo novo, chegando antes do aviso do main, dispara o mesmo procedimento", async () => {
    const { cliente, porta } = ligado(1);
    const motivos: unknown[] = [];
    cliente.onResync((m) => motivos.push(m));
    const p = cliente.request("query.communities");
    porta.entregar(hello(2));
    await expect(p).rejects.toMatchObject({ code: "E_CORE_RESTARTED" });
    expect(motivos).toEqual([{ tipo: "epoch", epoch: 2 }]);
    expect(cliente.epoch).toBe(2);
  });

  it("a mesma porta anexada duas vezes não duplica os quadros recebidos", () => {
    const cliente = new IpcClient();
    const porta = new PortaFalsa();
    cliente.attach(porta);
    cliente.attach(porta);
    porta.entregar(hello(1));
    const recebidos: unknown[] = [];
    cliente.subscribe("messages.appended", (d) => recebidos.push(d));
    porta.entregar({ t: "subOk", epoch: 1, id: porta.do("sub")[0]!.id, subId: 9 });
    porta.entregar({ t: "ev", epoch: 1, subId: 9, evSeq: 1, topic: "messages.appended", data: { a: 1 } });
    expect(recebidos).toEqual([{ a: 1 }]);
  });

  it("o primeiro `hello` do canal NÃO é reinício: quem espera por ele lê tudo, e não há resync", async () => {
    const cliente = new IpcClient();
    const porta = new PortaFalsa();
    const motivos: unknown[] = [];
    cliente.onResync((m) => motivos.push(m));
    cliente.attach(porta);
    const [um, outro] = [cliente.waitForHello(1000), cliente.waitForHello(1000)];
    porta.entregar(hello(1));
    await expect(um).resolves.toMatchObject({ epoch: 1 });
    await expect(outro).resolves.toMatchObject({ epoch: 1 });
    expect(motivos).toEqual([]);
  });

  it("o primeiro `hello`, quando quem esperava já desistiu, avisa a tela: o núcleo abriu", async () => {
    vi.useFakeTimers();
    try {
      const cliente = new IpcClient();
      const porta = new PortaFalsa();
      const motivos: unknown[] = [];
      cliente.onResync((m) => motivos.push(m));
      cliente.attach(porta);
      const desistiu = expect(cliente.waitForHello(1000)).rejects.toThrow(/hello/);
      await vi.advanceTimersByTimeAsync(1001);
      await desistiu;
      porta.entregar(hello(1));
      expect(motivos).toEqual([{ tipo: "epoch", epoch: 1 }]);
    } finally {
      vi.useRealTimers();
    }
  });
});
