// @vitest-environment jsdom
/**
 * Mensagens que chegaram depois, postas no lugar delas, antes de outras já lidas (§9 2.1): a faixa que as conta e leva até
 * a primeira. Vale para o canal e para a conversa direta.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarMensagens: vi.fn(async () => undefined),
  carregarMensagensAnteriores: vi.fn(async () => undefined),
  marcarCanalLido: vi.fn(),
}));

import type { Channel, Message } from "../../../domain/types";
import type { DmConversationItem, DmMessageDto, DmPeerRef } from "../../../ipc/dto";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { MessageList } from "../../channel/MessageList";
import { DmMessageList } from "../../dm/DmMessageList";
import { ChegaramNoMeio } from "../ChegaramNoMeio";

const ALTURA = 40;
/** Quanto a lista está rolada. Cabem dez linhas. */
let rolada = 0;
let naFrente = true;
/** As linhas até onde a tela foi levada. */
let levada: string[] = [];
beforeEach(() => {
  rolada = 0;
  naFrente = true;
  levada = [];
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    levada.push(this.id);
  };
  vi.spyOn(document, "hasFocus").mockImplementation(() => naFrente);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const n = /^msg-m(\d+)$/.exec(this.id)?.[1];
    const top = n === undefined ? 0 : Number(n) * ALTURA - rolada;
    return { top, bottom: top + (n === undefined ? 10 * ALTURA : ALTURA) } as DOMRect;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ids = (de: number, ate: number): string[] => Array.from({ length: ate - de + 1 }, (_, i) => `m${de + i}`);

function Conversa({ carregadas, atrasadas, tirar, aoIr }: {
  carregadas: string[];
  atrasadas: string[];
  tirar: (ids: readonly string[]) => void;
  aoIr: (id: string) => void;
}) {
  const lista = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={lista} data-testid="lista">
        {carregadas.map((id) => <p key={id} id={`msg-${id}`} />)}
      </div>
      <ChegaramNoMeio lista={lista} mensagens={carregadas.map((id) => ({ id }))} atrasadas={atrasadas} tirar={tirar} aoIr={aoIr} />
    </>
  );
}
function mostra(atrasadas: string[], carregadas = ids(1, 40)) {
  const tirar = vi.fn<(ids: readonly string[]) => void>();
  const aoIr = vi.fn<(id: string) => void>();
  const como = (a: string[], c = carregadas) => <Conversa carregadas={c} atrasadas={a} tirar={tirar} aoIr={aoIr} />;
  const { rerender } = render(como(atrasadas));
  return { tirar, aoIr, de: (a: string[], c?: string[]) => rerender(como(a, c)) };
}

describe("a faixa", () => {
  it("conta quantas chegaram, e leva até a primeira delas na ordem da conversa", () => {
    rolada = 30 * ALTURA;
    const { tirar, aoIr } = mostra(["m9", "m4", "m6"]);
    expect(screen.getByRole("status").textContent).toContain("Chegaram 3 mensagens mais antigas");
    fireEvent.click(screen.getByRole("button", { name: /Ver$/ }));
    expect([tirar.mock.calls, aoIr.mock.calls]).toEqual([[[["m9", "m4", "m6"]]], [["m4"]]]);
  });

  it("a que ainda não está carregada é a mais antiga de todas", () => {
    rolada = 30 * ALTURA;
    const { aoIr } = mostra(["m12", "m3"], ids(10, 40));
    fireEvent.click(screen.getByRole("button", { name: /Ver$/ }));
    expect(aoIr.mock.calls).toEqual([["m3"]]);
  });

  it("uma só é dita no singular, e dá para dispensar sem ir até ela", () => {
    rolada = 30 * ALTURA;
    const { tirar, aoIr } = mostra(["m4"]);
    expect(screen.getByRole("status").textContent).toContain("Chegou 1 mensagem mais antiga");
    fireEvent.click(screen.getByRole("button", { name: "Dispensar" }));
    expect([tirar.mock.calls, aoIr.mock.calls]).toEqual([[[["m4"]]], []]);
  });

  it("sem nenhuma, não há faixa", () => {
    mostra([]);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("a que está à vista não precisa de aviso", () => {
  it("nem a que entra onde se está lendo, nem aquela até onde se rolou", () => {
    rolada = 30 * ALTURA;
    const { tirar } = mostra(["m4", "m35"]);
    expect(tirar.mock.calls).toEqual([[["m35"]]]);
    rolada = 2 * ALTURA;
    fireEvent.scroll(screen.getByTestId("lista"));
    expect(tirar.mock.calls.at(-1)).toEqual([["m4"]]);
  });

  it("com a janela atrás de outra ninguém a viu: só quando a pessoa volta", () => {
    naFrente = false;
    const { tirar } = mostra(["m4"]);
    fireEvent.scroll(screen.getByTestId("lista"));
    expect(tirar).not.toHaveBeenCalled();
    naFrente = true;
    fireEvent.focus(window);
    expect(tirar.mock.calls).toEqual([[["m4"]]]);
  });

  it("e a que só agora ganhou linha na tela conta a partir de agora", () => {
    const atrasadas = ["m4"];
    const { tirar, de } = mostra(atrasadas, ids(10, 40));
    expect(tirar).not.toHaveBeenCalled();
    de(atrasadas, ids(1, 40));
    expect(tirar.mock.calls).toEqual([[["m4"]]]);
  });
});

describe("no canal e na conversa direta", () => {
  const [EU, BIA] = ["aa".repeat(32), "bb".repeat(32)];
  const inicial = [useCommunityStore, useMessageStore, useIdentityStore, useDmStore, useUiStore].map((s) => [s, s.getState()] as const);
  beforeEach(() => {
    for (const [s, estado] of inicial) (s.setState as (e: unknown, troca: true) => void)(estado, true);
    rolada = 30 * ALTURA;
  });
  const faixa = () => screen.queryByRole("status", { name: "" })?.textContent ?? null;

  it("o canal mostra as que o núcleo disse, e ir até lá apaga a faixa e aponta a mensagem", () => {
    const canal = { id: "ch1", communityId: "c1", categoryId: "cat1", type: "text", name: "geral", unreadCount: 0, pendingMentions: 0, muted: false } as Channel;
    const mensagem = (n: number) => ({
      id: `m${n}`, seq: n, channelId: canal.id, authorId: BIA, content: `texto ${n}`, timestamp: new Date(Date.UTC(2026, 11, 7, 12, n)).toISOString(),
      edited: false, pinned: false, reactions: [], attachments: [], mentions: [], deliveryState: "sent",
    }) as unknown as Message;
    useCommunityStore.setState({ remote: { ...ESPELHO_VAZIO, channels: { [canal.id]: canal }, euId: EU } });
    useMessageStore.setState({
      remoteMessages: { [canal.id]: ids(1, 40).map((_, i) => mensagem(i + 1)) },
      paginaPorCanal: { [canal.id]: { estado: "ok", temMais: false } },
    });
    render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    act(() => useMessageStore.getState().avisarAtrasadas(canal.id, ["m5", "m3"]));
    expect(faixa()).toContain("Chegaram 2 mensagens mais antigas");
    fireEvent.click(screen.getByRole("button", { name: /Ver$/ }));
    expect([faixa(), useMessageStore.getState().atrasadasPorCanal[canal.id] ?? []]).toEqual([null, []]);
    expect(levada).toEqual(["msg-m3"]);
  });

  it("e a conversa direta também", () => {
    const CONVERSA = "cc".repeat(32);
    const par: DmPeerRef = { key: BIA, displayName: "Bia", handle: "@bbbb-bbbb", avatarColor: 3 };
    const mensagem = (n: number): DmMessageDto => ({
      id: `m${n}`, ordSum: n, authorSeq: n, conversationId: CONVERSA, author: par, content: `texto ${n}`, ts: Date.UTC(2026, 11, 7, 12, n),
      clockSkewed: false, ackAhead: false, reactions: [], deleted: false,
    });
    useDmStore.setState({
      conversas: [{ conversationId: CONVERSA, peer: par, state: "accepted", sync: "synced", unread: { count: 0 } } as DmConversationItem],
      ativa: CONVERSA,
      porConversa: { [CONVERSA]: { mensagens: ids(1, 40).map((_, i) => mensagem(i + 1)), temMais: false } },
    });
    render(<DmMessageList conversationId={CONVERSA} nomeDe={(a) => a.displayName} onResponder={() => {}} onAbrirPar={() => {}} somenteLeitura={false} />);
    act(() => useDmStore.getState().avisarAtrasadas(CONVERSA, ["m7"]));
    expect(faixa()).toContain("Chegou 1 mensagem mais antiga");
    fireEvent.click(screen.getByRole("button", { name: /Ver$/ }));
    expect([faixa(), levada]).toEqual([null, ["msg-m7"]]);
  });
});
