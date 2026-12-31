// @vitest-environment jsdom
/**
 * O teclado no rail e na lista de canais (§6, emenda de 2026-12-23). Cada comunidade, canal, "+" e
 * "⋯" era uma parada de Tab: com 25 comunidades eram 82 até o campo de mensagem.
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Community, Member, Role } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useUiStore } from "../../../store/uiStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { ChannelList } from "../ChannelList";
import { CommunityRail } from "../CommunityRail";

const C = "c1";
const comunidade = (id: string, name: string): Community =>
  ({ id, name, iconColor: "accent", isFounder: false, categoryIds: id === C ? ["k1", "k2"] : [], roleIds: ["r1"], memberCount: 1, connection: { status: "connected", peers: 2 } }) as unknown as Community;
const canal = (id: string, categoryId: string, extra: Partial<Channel> = {}): Channel =>
  ({ id, communityId: C, categoryId, type: "text", name: id, unreadCount: 0, pendingMentions: 0, muted: false, ...extra }) as unknown as Channel;
const membro = (id: string): Member =>
  ({ identityId: id, communityId: C, displayName: id, handle: `@${id}`, avatarColor: "accent", roleIds: id === "Eu" ? ["r1"] : [], presence: "online", banned: false }) as unknown as Member;

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState(), voz: useVoiceStore.getState() };
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  useVoiceStore.setState(inicial.voz, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade(C, "Clã"), c2: comunidade("c2", "Banda"), c3: comunidade("c3", "Turma") },
      order: [C, "c2", "c3"],
      categories: {
        k1: { id: "k1", communityId: C, name: "Textos", channelIds: ["avisos", "geral"] } as never,
        k2: { id: "k2", communityId: C, name: "Salas", channelIds: ["estúdio"] } as never,
      },
      channels: { avisos: canal("avisos", "k1"), geral: canal("geral", "k1"), estúdio: canal("estúdio", "k2", { type: "voice", voiceParticipantIds: ["Caio", "Bia"] }) },
      roles: { r1: { id: "r1", communityId: C, name: "Moderador", position: 1, permissions: ["manage_channels", "voice_speak"] } as unknown as Role },
      membersByCommunity: { [C]: ["Eu", "Caio", "Bia"].map(membro) },
      euId: "Eu",
    },
    joinedCommunityIds: [C, "c2", "c3"],
    activeCommunityId: "c2",
  });
});
afterEach(cleanup);

const foco = () => {
  const el = document.activeElement as HTMLElement;
  return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
};
async function andar(user: ReturnType<typeof userEvent.setup>, tecla: string, vezes: number) {
  const vistos = [];
  for (let i = 0; i < vezes; i++) {
    await user.keyboard(`{${tecla}}`);
    vistos.push(foco());
  }
  return vistos;
}

describe("rail", () => {
  const montar = () => render(<><CommunityRail /><button type="button">depois</button></>);

  it("é uma parada de Tab só, a da comunidade aberta", async () => {
    const user = userEvent.setup();
    montar();
    await user.tab();
    expect(foco()).toBe("Banda");
    await user.tab();
    expect(foco()).toBe("depois");
  });

  it("as setas vão das conversas ao “+”, sem dar a volta; Home e End vão às pontas", async () => {
    const user = userEvent.setup();
    montar();
    await user.tab();
    await user.keyboard("{Home}");
    expect(foco()).toBe("Conversas diretas");
    expect(await andar(user, "ArrowDown", 6)).toEqual(["Favoritos", "Clã", "Banda", "Turma", "Criar ou entrar numa comunidade", "Criar ou entrar numa comunidade"]);
    expect(await andar(user, "ArrowUp", 2)).toEqual(["Turma", "Banda"]);
    await user.keyboard("{End}");
    expect(foco()).toBe("Criar ou entrar numa comunidade");
  });

  it("nas conversas diretas, a parada é a delas", async () => {
    const user = userEvent.setup();
    useUiStore.setState({ destino: "dm" });
    montar();
    await user.tab();
    expect(foco()).toBe("Conversas diretas");
    await user.tab();
    expect(foco()).toBe("depois");
  });

  it("no menu aberto as setas são do menu, e o Esc volta a quem o abriu", async () => {
    const user = userEvent.setup();
    montar();
    await user.tab();
    await user.keyboard("{End}{Enter}");
    await waitFor(() => expect(foco()).toContain("Criar comunidade"));
    await user.keyboard("{ArrowDown}");
    expect(foco()).toContain("Entrar com convite");
    await user.keyboard("{Escape}");
    expect(foco()).toBe("Criar ou entrar numa comunidade");
  });
});

describe("lista de canais", () => {
  const lista = (ativo?: string) => (
    <>
      <ChannelList community={comunidade(C, "Clã")} activeChannelId={ativo} onSelectChannel={vi.fn()} onJoinVoice={vi.fn()} />
      <button type="button">depois</button>
    </>
  );
  /** Tab até entrar na lista, que vem depois do cabeçalho e da busca. */
  async function entrar(user: ReturnType<typeof userEvent.setup>) {
    const nav = screen.getByRole("navigation", { name: "Canais" });
    for (let i = 0; i < 10 && !nav.contains(document.activeElement); i++) await user.tab();
  }

  it("o Tab entra no canal aberto, passa pelo “⋯” dele e sai", async () => {
    const user = userEvent.setup();
    render(lista("geral"));
    await entrar(user);
    expect(foco()).toBe("geral");
    await user.tab();
    expect(foco()).toBe("Opções de geral");
    await user.tab();
    expect(foco()).toBe("depois");
  });

  it("as setas passam por categorias, canais, quem está na sala e “Nova categoria”", async () => {
    const user = userEvent.setup();
    render(lista("geral"));
    await entrar(user);
    await user.keyboard("{Home}");
    expect(foco()).toBe("Textos");
    const vistos = await andar(user, "ArrowDown", 7);
    expect(vistos.map((v) => v.replace("AO VIVO", ""))).toEqual(["avisos", "geral", "Salas", "estúdio", "Caio", "Bia", "Nova categoria"]);
  });

  it("“+” e “⋯” da categoria ficam a um Tab do cabeçalho; dali as setas partem da linha", async () => {
    const user = userEvent.setup();
    render(lista("geral"));
    await entrar(user);
    await user.keyboard("{Home}");
    await user.tab();
    expect(foco()).toBe("Criar canal em Textos");
    await user.tab();
    expect(foco()).toBe("Opções da categoria Textos");
    // O caminho sem arrastar está no menu, e a seta dele não anda na lista.
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Mover para baixo" })).toBeTruthy());
    await waitFor(() => expect(foco()).toBe("Criar canal aqui"));
    await user.keyboard("{ArrowDown}");
    expect(foco()).toBe("Editar categoria");
    await user.keyboard("{Escape}");
    expect(foco()).toBe("Opções da categoria Textos");
    await user.keyboard("{ArrowDown}");
    expect(foco()).toBe("avisos");
  });

  it("volta à última linha focada, e abrir outro canal leva a parada com ele", async () => {
    const user = userEvent.setup();
    const { rerender } = render(lista("geral"));
    await entrar(user);
    await user.keyboard("{ArrowUp}");
    await user.tab();
    await user.tab();
    expect(foco()).toBe("depois");
    await user.tab({ shift: true });
    expect(foco()).toBe("Opções de avisos");
    await user.tab({ shift: true });
    expect(foco()).toBe("avisos");

    await user.keyboard("{Home}");
    act(() => (document.activeElement as HTMLElement).blur());
    rerender(lista("avisos"));
    await entrar(user);
    expect(foco()).toBe("avisos");
  });

  it("a pessoa que era a parada sai da sala, e a lista continua no Tab", async () => {
    const user = userEvent.setup();
    render(lista("geral"));
    await entrar(user);
    await user.keyboard("{End}{ArrowUp}");
    expect(foco()).toBe("Bia");
    act(() =>
      useCommunityStore.setState((s) => ({
        remote: { ...s.remote, channels: { ...s.remote.channels, estúdio: canal("estúdio", "k2", { type: "voice", voiceParticipantIds: ["Caio"] }) } },
      })),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "geral" }).tabIndex).toBe(0));
  });

  const some = (id: string) =>
    act(() =>
      useCommunityStore.setState((s) => {
        const { [id]: _, ...channels } = s.remote.channels;
        const categories = Object.fromEntries(
          Object.entries(s.remote.categories).map(([k, c]) => [k, { ...c, channelIds: c.channelIds.filter((x) => x !== id) }]),
        );
        return { remote: { ...s.remote, channels, categories } };
      }),
    );

  it("o canal que tinha o foco é excluído, e o foco fica com a linha que tomou o lugar", async () => {
    const user = userEvent.setup();
    render(lista("geral"));
    await entrar(user);
    await user.keyboard("{ArrowUp}");
    await user.tab();
    expect(foco()).toBe("Opções de avisos");
    some("avisos");
    expect(foco()).toBe("geral");
  });

  it("excluído pela caixa que ele abriu, o foco volta à lista quando ela fecha", async () => {
    const user = userEvent.setup();
    render(<>{lista("geral")}<dialog><button type="button">Excluir canal</button></dialog></>);
    await entrar(user);
    const caixa = document.querySelector("dialog")!;
    caixa.showModal();
    act(() => caixa.querySelector("button")!.focus());
    some("geral");
    expect(foco()).toBe("Excluir canal");
    act(() => {
      caixa.querySelector("button")!.blur();
      caixa.close();
    });
    expect(foco()).toBe("Salas");
    // Dali em diante a caixa não conta mais: quem saiu da lista não é puxado de volta.
    screen.getByRole("button", { name: "depois" }).focus();
    act(() => (document.activeElement as HTMLElement).blur());
    some("avisos");
    expect(document.activeElement).toBe(document.body);
  });

  it("sem canal aberto, o Tab entra pela primeira linha", async () => {
    const user = userEvent.setup();
    render(lista());
    await entrar(user);
    expect(foco()).toBe("Textos");
  });
});
