// @vitest-environment jsdom
/**
 * Em timeout o `fold` recusa toda operação minha (estágio 9, `E_TIMED_OUT`). A caixa seguia aberta,
 * e cada envio virava uma bolha que falhava. O que se afirma, do evento do núcleo até a tela: a caixa
 * dá lugar ao motivo com o prazo, no canal e na thread; o que escreve na mensagem fica à vista,
 * desligado, com o mesmo motivo; o que não escreve continua; e tudo volta sozinho, com o rascunho,
 * quando o prazo vence neste computador ou quando alguém revoga.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const nucleo = vi.hoisted(() => ({
  eu: {} as { timeoutUntil?: number; reason?: string },
  assinantes: [] as Array<[string, (dado: unknown) => void]>,
}));
vi.mock("../../../ipc/api", () => ({
  api: new Proxy({}, {
    get: (_, comando) => async () => {
      if (comando === "selfModeration") return { banned: false, kicked: false, ...nucleo.eu };
      throw new Error(`fora deste teste: ${String(comando)}`);
    },
  }),
  cliente: {
    subscribe: (topico: string, f: (dado: unknown) => void) => nucleo.assinantes.push([topico, f]),
    onResync: vi.fn(),
    handleCoreEpoch: vi.fn(),
  },
}));

import type { Channel, Community, Message } from "../../../domain/types";
import { abrirComunidade, assinarSincronizacao } from "../../../live/sincronizacao";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { ContextoRascunhos, criarRascunhos } from "../../../store/rascunhos";
import { useUiStore } from "../../../store/uiStore";
import { ChannelView } from "../ChannelView";
import { ThreadPanel } from "../ThreadPanel";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const MOTIVO = "Você está em timeout até 22:40";

const canal = {
  id: "ch1", communityId: C, categoryId: "cat1", type: "text", name: "geral", unreadCount: 0, pendingMentions: 0,
  muted: false, myPermissions: ["send_messages", "add_reactions", "pin_messages", "manage_messages"],
} as unknown as Channel;
const comunidade = {
  id: C, name: "Clã", iconColor: "accent", categoryIds: ["cat1"], roleIds: [], connection: { status: "connected", peers: 2 },
} as unknown as Community;

function mensagem(id: string, extra: Partial<Message> = {}): Message {
  return {
    id, seq: Number(id.slice(1)), channelId: canal.id, authorId: EU, content: `texto de ${id}`, timestamp: "2026-12-23T12:00:00.000Z",
    edited: false, pinned: false, reactions: [], attachments: [], mentions: [], deliveryState: "sent", ref: `ref-${id}`, ...extra,
  } as unknown as Message;
}

const inicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
};

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 22, 10) });
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useIdentityStore.setState(inicial.identidade, true);
  useUiStore.setState(inicial.ui, true);
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, communities: { [C]: comunidade }, order: [C], channels: { ch1: canal }, euId: EU },
    activeCommunityId: C,
  } as never);
  useIdentityStore.setState({
    identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
  nucleo.assinantes.length = 0;
  nucleo.eu = {};
  assinarSincronizacao();
  await abrirComunidade(C);
});
afterEach(async () => {
  cleanup();
  await timeout(null);
  vi.useRealTimers();
});

/** O que o núcleo faz: muda o que `query.selfModeration` responde e avisa por `members.changed`. */
async function timeout(ate: Date | null, reason?: string) {
  nucleo.eu = ate === null ? {} : { timeoutUntil: ate.getTime(), ...(reason !== undefined ? { reason } : {}) };
  await act(async () => {
    for (const [topico, f] of nucleo.assinantes) if (topico === "members.changed") f({ communityId: C, identityKeys: [EU] });
    await vi.advanceTimersByTimeAsync(50);
  });
}
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const MIN = 60_000;

function abrirCanal(mensagens: Message[] = []) {
  useMessageStore.setState({ remoteMessages: { ch1: mensagens } });
  const rascunhos = criarRascunhos();
  return render(
    <ContextoRascunhos.Provider value={rascunhos}>
      <ChannelView community={comunidade} channel={canal} onBack={() => {}} />
    </ContextoRascunhos.Provider>,
  );
}
const caixa = () => screen.queryByRole<HTMLTextAreaElement>("textbox", { name: "Conversar em #geral" });

it("a caixa dá lugar ao motivo com o prazo, e volta com o rascunho quando o prazo vence", async () => {
  abrirCanal();
  fireEvent.change(caixa()!, { target: { value: "pela metade" } });

  await timeout(new Date(2026, 11, 23, 22, 40), "Mensagens repetidas");
  expect(caixa()).toBeNull();
  expect(screen.getByText(MOTIVO)).toBeTruthy();
  expect(screen.getByText("Motivo: Mensagens repetidas")).toBeTruthy();

  await passar(29 * MIN);
  expect(caixa()).toBeNull();
  await passar(MIN);
  expect(caixa()?.value).toBe("pela metade");
  expect(screen.queryByText(MOTIVO)).toBeNull();
});

it("volta na hora quando alguém revoga, sem tomar o foco de quem está em outro lugar", async () => {
  abrirCanal([mensagem("m1", { authorId: BIA })]);
  fireEvent.click(screen.getByRole("button", { name: "Responder" }));
  expect(document.activeElement).toBe(caixa());

  await timeout(new Date(2026, 11, 23, 22, 40));
  screen.getByRole("button", { name: "Mais opções" }).focus();
  await timeout(null);
  expect(screen.getByText("Respondendo a")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Mais opções" }));
});

it("o prazo de outro dia vem com a data, e o que já venceu não fecha nada", async () => {
  abrirCanal();
  await timeout(new Date(2027, 0, 5, 9, 0));
  expect(screen.getByText("Você está em timeout até 5 jan 2027 às 09:00")).toBeTruthy();
  // O núcleo só esquece o vencido quando chega registro novo no log.
  await timeout(new Date(2026, 11, 23, 22, 0));
  expect(caixa()).not.toBeNull();
});

it("o que escreve na mensagem fica à vista, desligado, com o motivo; copiar e ver a thread seguem", async () => {
  const reagir = vi.spyOn(useMessageStore.getState(), "toggleReaction");
  abrirCanal([
    mensagem("m1", { reactions: [{ emoji: "👍", count: 1, userIds: [BIA] }] } as never),
  ]);
  await timeout(new Date(2026, 11, 23, 22, 40));

  const desligado = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled");
  const linha = within(screen.getByRole("article"));
  for (const nome of ["Reagir", "Responder", "Adicionar reação"]) {
    const botao = linha.getByRole("button", { name: `${nome}. ${MOTIVO}` });
    expect(desligado(botao)).toBe(true);
    fireEvent.click(botao);
  }
  fireEvent.click(linha.getByRole("button", { name: /👍/ }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Respondendo a")).toBeNull();
  expect(reagir).not.toHaveBeenCalled();

  fireEvent.click(linha.getByRole("button", { name: "Mais opções" }));
  const itens = screen.getAllByRole("menuitem");
  const nomes = (os: HTMLElement[]) => os.map((i) => i.textContent);
  expect(nomes(itens.filter(desligado))).toEqual([
    "Adicionar reação", "Responder", "Responder em thread", "Fixar mensagem", "Editar mensagem", "Apagar mensagem",
  ]);
  expect(nomes(itens.filter((i) => !desligado(i)))).toEqual(["Copiar texto", "Copiar link da mensagem"]);
  // O motivo é dito uma vez no menu, e cada item desligado aponta para ele.
  const menu = within(screen.getByRole("menu"));
  expect(menu.getAllByText(MOTIVO)).toHaveLength(1);
  expect(itens[0]!.getAttribute("aria-describedby")).toBe(menu.getByText(MOTIVO).id);

  fireEvent.click(screen.getByRole("menuitem", { name: "Editar mensagem" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("menu")).toBeTruthy();

  await timeout(null);
  expect(linha.getByRole("button", { name: "Reagir" }).getAttribute("aria-disabled")).toBeNull();
});

it("a edição aberta guarda o texto e só não salva até o prazo", async () => {
  const editar = vi.spyOn(useMessageStore.getState(), "editMessage");
  useMessageStore.setState({ editMessage: editar as never });
  abrirCanal([mensagem("m1")]);
  act(() => useUiStore.getState().pedirEdicao("msg-m1"));
  const editor = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Editar mensagem" });
  fireEvent.change(editor(), { target: { value: "texto novo" } });

  await timeout(new Date(2026, 11, 23, 22, 40));
  fireEvent.keyDown(editor(), { key: "Enter" });
  expect(editar).not.toHaveBeenCalled();
  expect(editor().value).toBe("texto novo");
  expect(within(screen.getByRole("article")).getByText(MOTIVO)).toBeTruthy();

  await passar(30 * MIN);
  fireEvent.keyDown(editor(), { key: "Enter" });
  expect(editar).toHaveBeenCalledOnce();
});

it("na thread, a caixa também dá lugar ao motivo; sem escrever, a thread que existe se abre", async () => {
  const raiz = mensagem("m1", { threadId: "t1" } as never);
  useMessageStore.setState({
    remoteMessages: { ch1: [raiz, mensagem("m2", { threadId: "t1", threadReply: true } as never)] },
    remoteThreads: { t1: { id: "t1", rootMessageId: "m1", channelId: "ch1" } },
  } as never);
  render(<ThreadPanel channel={canal} rootMessageId="m1" readOnly={false} onClose={() => {}} />);
  expect(screen.getByRole("textbox", { name: "Responder na thread" })).toBeTruthy();
  await timeout(new Date(2026, 11, 23, 22, 40));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByText(MOTIVO)).toBeTruthy();
  await timeout(null);
  expect(screen.getByRole("textbox", { name: "Responder na thread" })).toBeTruthy();
});
