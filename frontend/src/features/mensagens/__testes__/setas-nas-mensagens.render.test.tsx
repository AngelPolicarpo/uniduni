// @vitest-environment jsdom
/**
 * O teclado nas listas de mensagens (§6, emenda de 2026-12-23), igual no canal, na thread e na
 * conversa direta. Avatar, nome e cada ação eram uma parada de Tab: com 50 mensagens carregadas,
 * mais de 200 entre o cabeçalho e o campo de escrever.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  carregarMensagensAnteriores: vi.fn(async () => undefined),
  marcarCanalLido: vi.fn(),
  avisarQueEstouDigitando: vi.fn(),
}));
vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  carregarAnteriores: vi.fn(async () => true),
}));

import type { Channel, Message } from "../../../domain/types";
import type { DmConversationItem, DmMessageDto } from "../../../ipc/dto";
import { carregarMensagensAnteriores } from "../../../live/sincronizacao";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { MessageList } from "../../channel/MessageList";
import { ThreadPanel } from "../../channel/ThreadPanel";
import { DmMessageList } from "../../dm/DmMessageList";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CONVERSA = "cc".repeat(32);

const canal = {
  id: "ch1", communityId: C, categoryId: "k1", type: "text", name: "geral", unreadCount: 0, pendingMentions: 0,
  muted: false, myPermissions: ["send_messages", "add_reactions"],
} as unknown as Channel;

/** `m4` continua o bloco de `m3`: não traz o nome de quem escreveu. */
const TEXTOS: Array<[autor: string, texto: string]> = [
  [BIA, "primeira"],
  [BIA, "segunda, com https://exemplo.example/a"],
  [EU, "terceira"],
  [EU, "quarta"],
];
const quando = (i: number) => new Date(2026, 11, 7, 12, i);

function doCanal(i: number, extra: Partial<Message> = {}): Message {
  const [authorId, content] = TEXTOS[i - 1]!;
  return {
    id: `m${i}`, seq: i, channelId: canal.id, authorId, content, timestamp: quando(i).toISOString(), edited: false,
    pinned: false, reactions: [], attachments: [], mentions: [], deliveryState: "sent", ...extra,
  } as unknown as Message;
}
function daConversa(i: number): DmMessageDto {
  const [autor, content] = TEXTOS[i - 1]!;
  return {
    id: `m${i}`, ordSum: i, authorSeq: i, conversationId: CONVERSA, content, ts: quando(i).getTime(), clockSkewed: false,
    ackAhead: false, reactions: [], deleted: false,
    author: { key: autor, displayName: autor === EU ? "Ana" : "Bia", handle: "@h", avatarColor: 1 },
  };
}

const THREAD = { id: "t1", rootMessageId: "m1", channelId: canal.id };
const noCanal = (ids: number[]) => useMessageStore.setState({ remoteMessages: { [canal.id]: ids.map((i) => doCanal(i)) } });
const naThread = (ids: number[]) =>
  useMessageStore.setState({
    remoteMessages: { [canal.id]: ids.map((i) => doCanal(i, { threadId: THREAD.id })) },
    remoteThreads: { t1: THREAD },
  } as never);
const naDireta = (ids: number[]) =>
  useDmStore.setState({
    conversas: [{ conversationId: CONVERSA, peer: daConversa(1).author, state: "accepted", unread: { count: 0 } } as DmConversationItem],
    porConversa: { [CONVERSA]: { mensagens: ids.map(daConversa), temMais: false } },
  });

const LISTAS = [
  {
    nome: "canal",
    guardar: noCanal,
    lista: <MessageList channel={canal} readOnly={false} onReply={() => {}} />,
    acoes: ["Ver perfil de Ana", "Ana", "Reagir", "Responder", "Mais opções"],
  },
  {
    nome: "thread",
    guardar: naThread,
    lista: <ThreadPanel channel={canal} rootMessageId="m1" readOnly={false} onClose={() => {}} />,
    acoes: ["Ver perfil de Ana", "Ana", "Reagir", "Mais opções"],
  },
  {
    nome: "conversa direta",
    guardar: naDireta,
    lista: <DmMessageList conversationId={CONVERSA} nomeDe={(a) => a.displayName} onResponder={() => {}} onAbrirPar={() => {}} />,
    acoes: ["Reagir", "Responder", "Mais opções"],
  },
] as const;

const inicial = {
  comunidade: useCommunityStore.getState(), mensagens: useMessageStore.getState(), dm: useDmStore.getState(),
  identidade: useIdentityStore.getState(), ui: useUiStore.getState(),
};
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useDmStore.setState(inicial.dm, true);
  useUiStore.setState(inicial.ui, true);
  useIdentityStore.setState({ ...inicial.identidade, identity: { id: EU, handle: "@a", displayName: "Ana", avatarColor: "accent", publicKey: EU } as never });
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      channels: { [canal.id]: canal },
      membersByCommunity: {
        [C]: [[EU, "Ana"], [BIA, "Bia"]].map(([identityId, displayName]) => ({ identityId, communityId: C, displayName, handle: "@h", avatarColor: "accent", roleIds: [], presence: "online" })) as never,
      },
      euId: EU,
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Teclado = ReturnType<typeof userEvent.setup>;
const linha = (id: string) => document.querySelector<HTMLElement>(`[data-mensagem="${id}"]`)!;
const rolo = () => document.querySelector("[data-mensagem]")!.closest<HTMLElement>(".overflow-y-auto")!;
/** O id, quando o foco é a própria mensagem; numa ação dela, o nome da ação. */
const foco = () => {
  const el = document.activeElement as HTMLElement;
  return el.dataset["mensagem"] ?? (el.getAttribute("aria-label") ?? el.textContent)!.trim();
};
const naLista = () => rolo().contains(document.activeElement);

function abrir({ guardar, lista }: (typeof LISTAS)[number], ids = [1, 2, 3]): Teclado {
  guardar(ids);
  render(<><button type="button">antes</button>{lista}<button type="button">depois</button></>);
  return userEvent.setup();
}
async function entrar(user: Teclado, { shift = false } = {}) {
  act(() => screen.getByRole("button", { name: shift ? "depois" : "antes" }).focus());
  for (let i = 0; i < 20 && !naLista(); i++) await user.tab({ shift });
}
async function andar(user: Teclado, teclas: string) {
  const vistos = [];
  for (const tecla of teclas.split(" ")) {
    await user.keyboard(`{${tecla}}`);
    vistos.push(foco());
  }
  return vistos;
}

describe.each(LISTAS)("$nome", (onde) => {
  it("é uma parada de Tab só: a mensagem mais nova, com as ações dela logo depois", async () => {
    const user = abrir(onde);
    await entrar(user);
    expect(foco()).toBe("m3");
    const vistos = [];
    for (let i = 0; i < 20; i++) {
      await user.tab();
      if (!naLista()) break;
      vistos.push(foco());
    }
    expect(vistos).toEqual(onde.acoes);
  });

  it("vindo da caixa, Shift+Tab cai na mensagem, e não na última ação dela", async () => {
    const user = abrir(onde);
    await entrar(user, { shift: true });
    expect(foco()).toBe("m3");
    await user.tab({ shift: true });
    expect(naLista()).toBe(false);
  });

  it("as setas andam de mensagem em mensagem, sem dar a volta; Home e End vão às pontas", async () => {
    const user = abrir(onde);
    await entrar(user);
    expect(await andar(user, "ArrowUp ArrowUp ArrowUp")).toEqual(["m2", "m1", "m1"]);
    expect(await andar(user, "ArrowDown End ArrowDown Home")).toEqual(["m2", "m3", "m3", "m1"]);
  });

  it("de uma ação, as setas partem da mensagem dela", async () => {
    const user = abrir(onde);
    await entrar(user);
    await user.tab();
    expect(await andar(user, "ArrowUp")).toEqual(["m2"]);
    await user.tab();
    expect(linha("m2").contains(document.activeElement)).toBe(true);
    expect(await andar(user, "ArrowDown")).toEqual(["m3"]);
  });

  it("volta à última focada; sem nenhuma, vai à que acabou de chegar", async () => {
    const user = abrir(onde);
    act(() => onde.guardar([1, 2, 3, 4]));
    await entrar(user);
    expect(foco()).toBe("m4");
    await andar(user, "ArrowUp ArrowUp");
    await entrar(user, { shift: true });
    expect(foco()).toBe("m2");
  });

  it("a mensagem focada diz quem, quando e o quê, mesmo sem o nome à vista", () => {
    // As datas do mesmo ano omitem o ano no nome acessível.
    vi.setSystemTime(new Date(2026, 11, 10));
    abrir(onde, [1, 2, 3, 4]);
    expect(screen.getByRole("article", { name: "Bia, 7 dez 12:02", description: /^segunda, com https/ })).toBe(linha("m2"));
    expect(screen.getByRole("article", { name: "Ana, 7 dez 12:04", description: /^quarta/ })).toBe(linha("m4"));
    expect(linha("m4").textContent).not.toContain("Ana");
  });
});

describe("o que tem teclado próprio dentro da mensagem", () => {
  const [noCanalAberto] = LISTAS;

  it("no menu as setas são do menu, e o Esc volta a quem o abriu", async () => {
    const user = abrir(noCanalAberto);
    await entrar(user);
    screen.getAllByRole("button", { name: "Mais opções" }).at(-1)!.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("menuitem"));
    const primeiro = foco();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
    expect(foco()).not.toBe(primeiro);
    await user.keyboard("{Escape}");
    expect(foco()).toBe("Mais opções");
    expect(await andar(user, "ArrowUp")).toEqual(["m2"]);
  });

  it("no seletor de emoji as setas são dele", async () => {
    const user = abrir(noCanalAberto);
    await entrar(user);
    screen.getAllByRole("button", { name: "Reagir" }).at(-1)!.focus();
    await user.keyboard("{Enter}");
    const seletor = screen.getByRole("dialog");
    await waitFor(() => expect(seletor.contains(document.activeElement)).toBe(true));
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(seletor.contains(document.activeElement)).toBe(true);
  });

  it("no editor as setas são do texto, e os botões dele ficam a um Tab", async () => {
    const user = abrir(noCanalAberto);
    act(() => useUiStore.getState().pedirEdicao("msg-m3"));
    expect(foco()).toBe("Editar mensagem");
    expect(await andar(user, "ArrowUp Home ArrowDown End")).toEqual(Array(4).fill("Editar mensagem"));
    await user.tab();
    expect(foco()).toBe("Esc para cancelar");
    await user.tab({ shift: true });
    await user.keyboard("{Escape}");
    expect(await andar(user, "ArrowUp")).toEqual(["m2"]);
  });

  it("Shift e seta continuam estendendo a seleção do texto", async () => {
    const user = abrir(noCanalAberto);
    await entrar(user);
    await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(foco()).toBe("m3");
  });
});

it("a ação que some ao ser usada deixa o foco na mensagem dela", async () => {
  abrir(LISTAS[0]);
  const comReacao = doCanal(2, { reactions: [{ emoji: "👍", count: 1, userIds: [EU] }] } as never);
  act(() => useMessageStore.setState({ remoteMessages: { [canal.id]: [doCanal(1), comReacao, doCanal(3)] } }));
  const reacao = screen.getByRole("button", { name: /👍/ });
  act(() => reacao.focus());
  act(() => {
    // O Chromium avisa antes de tirar da tela quem tem o foco; o jsdom só tira.
    fireEvent.focusOut(reacao);
    noCanal([1, 2, 3]);
  });
  await waitFor(() => expect(foco()).toBe("m2"));
  // Sair da lista por querer é outra coisa: o foco não é puxado de volta.
  act(() => linha("m2").blur());
  await act(async () => noCanal([1, 2, 3, 4]));
  expect(document.activeElement).toBe(document.body);
});

it("pedir as anteriores pelo teclado leva o foco à mais antiga, de onde a ↑ continua", async () => {
  useMessageStore.setState({ paginaPorCanal: { [canal.id]: { estado: "ok", temMais: true, cursorAnterior: "c" } } });
  const user = abrir(LISTAS[0], [2, 3]);
  const botao = screen.getByRole("button", { name: "Carregar mensagens anteriores" });
  await user.click(botao);
  expect(document.activeElement).toBe(botao);
  await user.keyboard("{Enter}");
  expect(carregarMensagensAnteriores).toHaveBeenCalledTimes(2);
  expect(foco()).toBe("m2");
});

it("na mensagem mais alta que a lista, a seta rola até a borda dela antes de passar adiante", async () => {
  const user = abrir(LISTAS[0]);
  await entrar(user);
  await andar(user, "ArrowUp");
  let topo = 0;
  vi.spyOn(rolo(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 400));
  vi.spyOn(linha("m2"), "getBoundingClientRect").mockImplementation(() => new DOMRect(0, topo, 500, 1000));
  const teclar = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
  // `true` é a tecla que segue para o navegador, que rola.
  expect(teclar("ArrowDown")).toBe(true);
  topo = -300;
  expect([teclar("ArrowDown"), teclar("ArrowUp")]).toEqual([true, true]);
  expect(foco()).toBe("m2");
  topo = -600;
  expect(teclar("ArrowDown")).toBe(false);
  expect(foco()).toBe("m3");
});

it("as anteriores entram por cima e o foco continua na mensagem em que estava", async () => {
  const user = abrir(LISTAS[0], [3, 4]);
  await entrar(user);
  await andar(user, "Home");
  act(() => LISTAS[0].guardar([1, 2, 3, 4]));
  expect(foco()).toBe("m3");
  expect(await andar(user, "ArrowUp")).toEqual(["m2"]);
});

it("uma mensagem que chega só mexe na parada, e não no Tab de todas", async () => {
  abrir(LISTAS[0], [1, 2, 3]);
  const escrever = vi.spyOn(HTMLElement.prototype, "tabIndex", "set");
  act(() => LISTAS[0].guardar([1, 2, 3, 4]));
  await waitFor(() => expect(linha("m4").tabIndex).toBe(0));
  const tocadas = new Set(escrever.mock.contexts.map((el) => (el as HTMLElement).closest<HTMLElement>("[data-mensagem]")!.dataset["mensagem"]));
  escrever.mockRestore();
  expect([...tocadas].sort()).toEqual(["m3", "m4"]);
});
