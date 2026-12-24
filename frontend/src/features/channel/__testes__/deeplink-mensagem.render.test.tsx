// @vitest-environment jsdom
/**
 * B20 — render de `DeepLinkMensagem` (§132.1, §132.6), declarado "coberto pelo
 * `smoke:deeplink`, JSX não". O smoke confere que o link chega ao renderer e produz efeito; o
 * que ele não separa é o que a tela faz com cada resposta de `link.resolveMessage`. É isso que
 * se prende aqui: não perguntar ao núcleo antes de haver núcleo, navegar e fechar no `ok`, e
 * uma tela própria para cada desfecho que não abre.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";
import { api } from "../../../ipc/api";
import type { ResolvedMessageLink } from "../../../ipc/dto";
import { useDeeplinks } from "../../../live/deeplink";
import { useSessao } from "../../../live/sessao";
import type { Message } from "../../../domain/types";
import { useCommunityStore } from "../../../store/communityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { DeepLinkMensagem } from "../DeepLinkMensagem";

const REF = "M".repeat(86);

const estadoInicial = {
  deeplinks: useDeeplinks.getState(),
  sessao: useSessao.getState(),
  comunidade: useCommunityStore.getState(),
  ui: useUiStore.getState(),
  mensagens: useMessageStore.getState(),
};

beforeEach(() => {
  useDeeplinks.setState(estadoInicial.deeplinks, true);
  useSessao.setState(estadoInicial.sessao, true);
  useCommunityStore.setState(estadoInicial.comunidade, true);
  useUiStore.setState(estadoInicial.ui, true);
  useMessageStore.setState(estadoInicial.mensagens, true);
  vi.restoreAllMocks();
});
afterEach(cleanup);

function chegaLink(resposta: ResolvedMessageLink, estado: "pronto" | "conectando" = "pronto") {
  const resolve = vi.spyOn(api, "resolveMessageLink").mockResolvedValue(resposta);
  useSessao.setState({ estado } as never);
  render(<DeepLinkMensagem />);
  act(() => {
    useDeeplinks.setState({ mensagem: { ref: REF, resultado: null } });
  });
  return resolve;
}

describe("mensagem por deep link (§3.5, §132.1)", () => {
  it("antes de haver núcleo, a tela espera e não pergunta; com o núcleo pronto, pergunta uma vez", async () => {
    const resolve = chegaLink({ status: "deleted" }, "conectando");
    expect(screen.getByText("Abrindo o link…")).toBeTruthy();
    expect(resolve).not.toHaveBeenCalled();
    act(() => {
      useSessao.setState({ estado: "pronto" } as never);
    });
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    expect(resolve).toHaveBeenCalledWith(REF);
  });

  it("`ok`: leva à comunidade, ao canal e à mensagem, e fecha", async () => {
    useMessageStore.setState({ remoteMessages: { ch1: [{ id: "m1", channelId: "ch1" } as Message] } });
    chegaLink({ status: "ok", communityId: "c1", channelId: "ch1", messageId: "m1", seq: 9 });
    await waitFor(() => expect(useDeeplinks.getState().mensagem).toBeNull());
    expect(useCommunityStore.getState().activeCommunityId).toBe("c1");
    expect(useCommunityStore.getState().activeChannelByCommunity.c1).toBe("ch1");
    expect(useUiStore.getState().highlightedMessageId).toBe("m1");
    expect(screen.queryByText("Abrindo o link…")).toBeNull();
  });

  it("`ok` com a mensagem fora do trecho carregado: espera as páginas dela para fechar", async () => {
    let entregar: (pagina: unknown) => void = () => {};
    vi.spyOn(api, "messages").mockReturnValue(new Promise((r) => (entregar = r)) as never);
    useMessageStore.setState({
      remoteMessages: { ch1: [] },
      paginaPorCanal: { ch1: { estado: "ok", temMais: true, cursorAnterior: "c" } },
    });
    chegaLink({ status: "ok", communityId: "c1", channelId: "ch1", messageId: "m1", seq: 9 });
    await waitFor(() => expect(useCommunityStore.getState().activeChannelByCommunity.c1).toBe("ch1"));
    expect(screen.getByText("Abrindo o link…")).toBeTruthy();
    expect(useUiStore.getState().highlightedMessageId).toBeNull();

    await act(async () => entregar({ messages: [], hasMore: false }));
    await waitFor(() => expect(useDeeplinks.getState().mensagem).toBeNull());
    expect(useUiStore.getState().highlightedMessageId).toBe("m1");
  });

  it("`deleted`: diz que foi apagada ou ocultada, sem escolher uma das causas", async () => {
    chegaLink({ status: "deleted" });
    expect(await screen.findByText("Esta mensagem não está disponível")).toBeTruthy();
    expect(screen.getByText(/apagada ou ocultada pela moderação, ou o canal/)).toBeTruthy();
  });

  it("`malformed`: o link não é válido", async () => {
    chegaLink({ status: "malformed" });
    expect(await screen.findByText("Este link não é válido")).toBeTruthy();
  });

  it("`not-member`: não há diretório; \"Colar um convite\" abre a entrada manual", async () => {
    chegaLink({ status: "not-member", communityId: "c9" });
    fireEvent.click(await screen.findByRole("button", { name: "Colar um convite" }));
    expect(useUiStore.getState().overlay).toBe("join-community");
    expect(useUiStore.getState().joinSource).toBe("manual");
    expect(useDeeplinks.getState().mensagem).toBeNull();
  });

  it("falha do comando vira `malformed`, nunca um spinner eterno", async () => {
    vi.spyOn(api, "resolveMessageLink").mockRejectedValue(new Error("caiu"));
    useSessao.setState({ estado: "pronto" } as never);
    render(<DeepLinkMensagem />);
    act(() => {
      useDeeplinks.setState({ mensagem: { ref: REF, resultado: null } });
    });
    expect(await screen.findByText("Este link não é válido")).toBeTruthy();
  });
});
