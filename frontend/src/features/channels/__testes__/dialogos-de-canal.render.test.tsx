// @vitest-environment jsdom
/**
 * `frontend.md` §10 3.4 — os diálogos de canal e categoria: o que se salva é o que a tela diz,
 * nada que foi digitado some calado, e o que não pode ser excluído não é oferecido.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => {
  const criar = () => ({
    channelCreate: vi.fn(async (_arg: unknown): Promise<unknown> => ({ channelId: "novo", seq: 1 })),
    channelUpdate: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
    channelMove: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
    channelDelete: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1, droppedQueued: 0 })),
    categoryCreate: vi.fn(async (_arg: unknown): Promise<unknown> => ({ categoryId: "catNova", seq: 1 })),
    categoryDelete: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1, movedChannels: 0, deletedChannels: 0 })),
    overwriteSet: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  });
  return { ...criar(), criar };
});
vi.mock("../../../ipc/api", async (original) => ({
  ...(await original<typeof import("../../../ipc/api")>()),
  api: new Proxy(
    {},
    { get: (_alvo, nome: string) => (api as unknown as Record<string, unknown>)[nome] ?? vi.fn(async () => null) },
  ),
}));
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarComunidade: vi.fn(async () => undefined),
}));

import type { Channel, Community, Permission, Role } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { motivoDaRecusa } from "../../../live/recusas";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useToastStore } from "../../../store/toastStore";
import { useUiStore, type ChannelDialog } from "../../../store/uiStore";
import { ChannelDialogs } from "../ChannelDialogs";
import { excluirCategoriaVazia } from "../moverCanal";

const C = "c1";
const EU = "aa".repeat(32);

const cargo = (id: string, name: string, position: number, permissions: Permission[], extra: Partial<Role> = {}) =>
  ({ id, communityId: C, name, position, permissions, mentionable: false, memberCount: 1, color: "accent", ...extra }) as unknown as Role;

const canal = (id: string, categoryId: string, extra: Partial<Channel> = {}) =>
  ({
    id,
    communityId: C,
    categoryId,
    type: "text",
    name: id,
    unreadCount: 0,
    pendingMentions: 0,
    muted: false,
    speechMode: "free",
    queueTurnSeconds: 300,
    ...extra,
  }) as Channel;

const recusa = (code: string) => new IpcCommandError({ code, message: "" } as never);
const avisos = () => useToastStore.getState().toasts.map((t) => t.message);

const comunidade = {
  id: C,
  name: "Clã Teste",
  iconColor: "accent",
  isFounder: true,
  categoryIds: ["cat1", "cat2", "vazia"],
  roleIds: ["fund", "mod", "base"],
  memberCount: 1,
  connection: { status: "connected", peers: 2 },
} as unknown as Community;

/** Texto em cat1, voz em cat2 e uma categoria sem canal nenhum. */
function montar(
  dialogo: NonNullable<ChannelDialog>,
  { canais = [canal("geral", "cat1"), canal("avisos", "cat1"), canal("Sala", "cat2", { type: "voice" })], status = "connected" } = {},
) {
  const de = (categoria: string) => canais.filter((c) => c.categoryId === categoria).map((c) => c.id);
  const com = { ...comunidade, connection: { status, peers: 1 } } as Community;
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: com },
      order: [C],
      categories: {
        cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: de("cat1"), collapsed: false, overwrites: [] },
        cat2: { id: "cat2", communityId: C, name: "Jogos", channelIds: de("cat2"), collapsed: false, overwrites: [] },
        vazia: { id: "vazia", communityId: C, name: "Arquivo", channelIds: [], collapsed: false, overwrites: [] },
      },
      channels: Object.fromEntries(canais.map((c) => [c.id, c])),
      roles: {
        fund: cargo("fund", "Fundadora", 3, ["manage_channels", "manage_roles", "manage_messages", "send_messages"], { isFounder: true }),
        mod: cargo("mod", "Moderação", 2, ["manage_messages"]),
        base: cargo("base", "Membros", 1, ["send_messages"], { isDefault: true }),
      },
      membersByCommunity: {
        [C]: [{ identityId: EU, communityId: C, displayName: "Lia", handle: "@a", avatarColor: "accent", roleIds: ["fund", "base"], joinedAt: "", presence: "online", banned: false }] as never,
      },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  } as never);
  useUiStore.setState({ channelDialog: dialogo });
  return render(<ChannelDialogs community={com} />);
}

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState(), toast: useToastStore.getState() };
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  useToastStore.setState(inicial.toast, true);
  Object.assign(api, api.criar());
});
afterEach(cleanup);

const botao = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const caixa = (nome: string | RegExp) => screen.getByRole("checkbox", { name: nome }) as HTMLInputElement;
const clicar = async (alvo: HTMLElement) => {
  await act(async () => {
    fireEvent.click(alvo);
  });
};
const escolher = (rotulo: string, value: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
const digitar = escolher;
const esc = () =>
  act(() => {
    screen.getAllByRole("dialog").at(-1)!.dispatchEvent(new Event("cancel", { cancelable: true }));
  });

describe("editar canal — salvar faz o que a tela diz", () => {
  it("ligar somente-leitura num canal aberto marca quem modera, e salvar tranca os outros", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    fireEvent.click(screen.getByRole("switch", { name: "Somente leitura" }));
    expect([caixa("Fundadora").checked, caixa("Moderação").checked, caixa(/^Membros/).checked]).toEqual([true, true, false]);
    expect(botao("Salvar alterações").disabled).toBe(false);
    await clicar(botao("Salvar alterações"));
    expect(api.channelUpdate).toHaveBeenCalledWith({ communityId: C, channelId: "geral", readOnlyForRoleIds: ["base"] });
  });

  it.each([
    [true, "auto"],
    [false, "smooth"],
  ])("ligar somente-leitura traz os cargos à vista (movimento reduzido: %s, rolagem: %s)", (reduzido, behavior) => {
    vi.stubGlobal("matchMedia", (consulta: string) => ({ matches: reduzido && consulta.includes("reduced-motion") }));
    const rolar = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: rolar });
    montar({ kind: "edit-channel", channelId: "geral" });
    fireEvent.click(screen.getByRole("switch", { name: "Somente leitura" }));
    expect(rolar).toHaveBeenCalledWith({ block: "nearest", behavior });
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    vi.unstubAllGlobals();
  });

  it("com o cargo de todos marcado, diz que o canal continua aberto", () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    fireEvent.click(screen.getByRole("switch", { name: "Somente leitura" }));
    fireEvent.click(caixa(/^Membros/));
    expect(screen.getByText("Todo mundo tem o cargo Membros. Com ele marcado, o canal continua aberto.")).toBeTruthy();
  });

  it("“+ Nova categoria…” cria a categoria no fim e leva o canal para ela", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    escolher("Categoria", "__new__");
    expect(screen.queryByText("Digite um nome para a categoria.")).toBeNull();
    digitar("Nome da nova categoria", "Eventos");
    await clicar(botao("Salvar alterações"));
    expect(api.categoryCreate).toHaveBeenCalledWith({ communityId: C, name: "Eventos", afterCategoryId: "vazia" });
    expect(api.channelMove).toHaveBeenCalledWith({ communityId: C, channelId: "geral", categoryId: "catNova" });
  });

  it("canal de voz não tem somente-leitura", () => {
    montar({ kind: "edit-channel", channelId: "Sala" });
    expect(screen.queryByRole("switch", { name: "Somente leitura" })).toBeNull();
  });
});

describe("nada do que foi mexido some calado", () => {
  it("Esc com edição pergunta, e continuar devolve o que estava escrito", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    digitar("Nome", "conversa");
    esc();
    const pergunta = screen.getByRole("dialog", { name: "Descartar as alterações?" });
    await clicar(within(pergunta).getByRole("button", { name: "Continuar editando" }));
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("conversa");
    await clicar(botao("Cancelar"));
    await clicar(within(screen.getByRole("dialog", { name: "Descartar as alterações?" })).getByRole("button", { name: "Descartar" }));
    expect(useUiStore.getState().channelDialog).toBeNull();
    expect(api.channelUpdate).not.toHaveBeenCalled();
  });

  it("salvar uma aba não fecha por cima do que a outra tem por salvar", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    digitar("Nome", "conversa");
    fireEvent.click(screen.getByRole("tab", { name: "Permissões" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Enviar mensagens" })).getByRole("radio", { name: "Negar" }));
    await clicar(botao("Salvar permissões"));
    expect(api.overwriteSet).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("tab", { name: "Visão geral" }).getAttribute("aria-selected")).toBe("true");
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("conversa");
    expect(botao("Salvar alterações").disabled).toBe(false);
  });

  it("desistir de excluir volta para o editor, com a edição", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    digitar("Nome", "conversa");
    await clicar(botao("Excluir canal"));
    await clicar(within(screen.getByRole("dialog", { name: "Excluir #geral?" })).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog", { name: "Excluir #geral?" })).toBeNull();
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("conversa");
  });

  it("canal recusado depois da categoria nova: tentar de novo não cria outra categoria", async () => {
    api.channelCreate.mockImplementationOnce(async () => {
      throw recusa("E_LIMIT_EXCEEDED");
    });
    montar({ kind: "create-channel" });
    digitar("Nome", "regras");
    escolher("Categoria", "__new__");
    digitar("Nome da nova categoria", "Eventos");
    await clicar(botao("Criar canal"));
    expect(screen.getByRole("alert").textContent).toBe(motivoDaRecusa("E_LIMIT_EXCEEDED"));
    await clicar(botao("Criar canal"));
    expect(api.categoryCreate).toHaveBeenCalledTimes(1);
    expect(api.channelCreate).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: "catNova", name: "regras" }));
  });
});

describe("criar canal", () => {
  it("sair do nome vazio para escolher Voz não acusa erro", () => {
    montar({ kind: "create-channel" });
    fireEvent.blur(screen.getByLabelText("Nome"));
    fireEvent.click(screen.getByRole("radio", { name: "Voz" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("o somente-leitura ligado antes de virar Voz não vai junto", async () => {
    montar({ kind: "create-channel" });
    digitar("Nome", "Lobby");
    fireEvent.click(screen.getByRole("switch", { name: "Somente leitura" }));
    fireEvent.click(screen.getByRole("radio", { name: "Voz" }));
    await clicar(botao("Criar canal"));
    expect(api.channelCreate).toHaveBeenCalledTimes(1);
    expect(api.channelCreate.mock.calls[0]![0]).not.toHaveProperty("readOnlyForRoleIds");
  });

  it("com a conta em uso noutro computador, o motivo está escrito, não só no botão desligado; sem ninguém online, dá para criar", () => {
    montar({ kind: "create-channel" }, { status: "elsewhere" });
    digitar("Nome", "regras");
    expect(botao("Criar canal").disabled).toBe(true);
    expect(screen.getByText("Você está usando esta conta em outro computador.")).toBeTruthy();
    cleanup();
    montar({ kind: "create-channel" }, { status: "alone" });
    digitar("Nome", "regras");
    expect(botao("Criar canal").disabled).toBe(false);
  });
});

describe("a regra do último canal é de texto (R-7)", () => {
  it("com um só de texto, a sala de voz não libera a exclusão dele", () => {
    montar({ kind: "edit-channel", channelId: "geral" }, { canais: [canal("geral", "cat1"), canal("Sala", "cat2", { type: "voice" })] });
    expect(screen.queryByRole("button", { name: "Excluir canal" })).toBeNull();
    expect(screen.getByText("Toda comunidade precisa de pelo menos um canal de texto, e este é o único.")).toBeTruthy();
  });

  it("e a sala de voz continua podendo sair", () => {
    montar({ kind: "edit-channel", channelId: "Sala" }, { canais: [canal("geral", "cat1"), canal("Sala", "cat2", { type: "voice" })] });
    expect(botao("Excluir canal").disabled).toBe(false);
  });

  it("a categoria que tem o último de texto só sai movendo os canais", () => {
    montar({ kind: "delete-category", categoryId: "cat1" });
    expect((screen.getByRole("radio", { name: "Excluir os 2 canais junto" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/O último canal de texto da comunidade está aqui/)).toBeTruthy();
  });
});

describe("excluir categoria", () => {
  it("o padrão move os canais; excluir junto é escolha, e o botão diz o que leva", async () => {
    montar({ kind: "delete-category", categoryId: "cat2" });
    expect(botao("Excluir categoria")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Excluir o canal junto" }));
    expect(screen.getByText(/Sala some para todo mundo, com as mensagens\. Não pode ser desfeito\./)).toBeTruthy();
    await clicar(botao("Excluir categoria e canal"));
    expect(api.categoryDelete).toHaveBeenCalledWith({ communityId: C, categoryId: "cat2", deleteChannels: true });
  });

  it("o cartão da opção escolhe por inteiro, inclusive onde explica o que se perde", () => {
    montar({ kind: "delete-category", categoryId: "cat2" });
    const efeito = screen.getByText(/^Sala some para todo mundo/);
    const opcao = screen.getByRole("radio", { name: "Excluir o canal junto", description: efeito.textContent! }) as HTMLInputElement;
    fireEvent.click(efeito);
    expect(opcao.checked).toBe(true);
    expect(botao("Excluir categoria e canal")).toBeTruthy();
  });

  it("sem mexer em nada, os canais mudam de categoria", async () => {
    montar({ kind: "delete-category", categoryId: "cat1" });
    await clicar(botao("Excluir categoria"));
    expect(api.categoryDelete).toHaveBeenCalledWith({ communityId: C, categoryId: "cat1", moveChannelsTo: "cat2" });
    expect(avisos().at(-1)).toBe("A categoria Geral foi excluída. Os canais dela foram para Jogos.");
  });

  it("vazia sai direto, pela forma que não apaga canal criado no mesmo instante", async () => {
    montar({ kind: "create-category" });
    await act(async () => {
      expect(await excluirCategoriaVazia(C, "vazia")).toBe(true);
    });
    expect(api.categoryDelete).toHaveBeenCalledWith({ communityId: C, categoryId: "vazia", moveChannelsTo: "cat1" });
    expect(avisos().at(-1)).toBe("A categoria Arquivo foi excluída");
  });
});

describe("o diálogo perde o chão (§18)", () => {
  const semCanal = (id: string) =>
    act(() =>
      useCommunityStore.setState((s) => {
        const channels = { ...s.remote.channels };
        delete channels[id];
        return { remote: { ...s.remote, channels } };
      }),
    );

  it("canal excluído por outra pessoa: fecha e diz qual", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    semCanal("geral");
    await waitFor(() => expect(useUiStore.getState().channelDialog).toBeNull());
    expect(avisos()).toEqual(["#geral foi excluído enquanto você editava"]);
  });

  it("canal que eu mesmo excluí: só o meu aviso", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    let responder: (v: unknown) => void = () => undefined;
    api.channelDelete.mockImplementationOnce(() => new Promise((r) => (responder = r)));
    await clicar(botao("Excluir canal"));
    await clicar(within(screen.getByRole("dialog", { name: "Excluir #geral?" })).getByRole("button", { name: "Excluir canal" }));
    // O evento da estrutura pode chegar antes da resposta do comando.
    semCanal("geral");
    await act(async () => responder({ seq: 2, droppedQueued: 0 }));
    expect(avisos()).toEqual(["#geral foi excluído"]);
  });

  it("perdi a permissão com o diálogo aberto: fecha com o motivo", async () => {
    montar({ kind: "create-channel" });
    act(() =>
      useCommunityStore.setState((s) => ({
        remote: { ...s.remote, membersByCommunity: { [C]: s.remote.membersByCommunity[C]!.map((m) => ({ ...m, roleIds: ["base"] })) } },
      })),
    );
    await waitFor(() => expect(useUiStore.getState().channelDialog).toBeNull());
    expect(avisos()).toEqual(["Você não gerencia mais os canais desta comunidade"]);
  });
});

describe("o que outra pessoa muda com o editor aberto", () => {
  const mudar = (parte: (r: ReturnType<typeof useCommunityStore.getState>["remote"]) => object) =>
    act(() => useCommunityStore.setState((s) => ({ remote: { ...s.remote, ...parte(s.remote) } })));
  const mudarCanal = (id: string, m: Partial<Channel>) =>
    mudar((r) => ({ channels: { ...r.channels, [id]: { ...r.channels[id]!, ...m } } }));
  const naoSalvos = () => screen.queryAllByText("(não salvo)").map((e) => e.closest("button")?.textContent);

  it("aparece nele, não vira alteração minha, e fechar não pergunta nada", () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    mudarCanal("geral", { name: "praça" });
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("praça");
    expect(botao("Salvar alterações").disabled).toBe(true);
    esc();
    expect(screen.queryByRole("dialog", { name: "Descartar as alterações?" })).toBeNull();
  });

  it("não é desfeito quando salvo outro campo", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    mudarCanal("geral", { name: "praça" });
    digitar("Tópico (opcional)", "Assuntos do dia");
    await clicar(botao("Salvar alterações"));
    expect(api.channelUpdate).toHaveBeenCalledExactlyOnceWith({ communityId: C, channelId: "geral", topic: "Assuntos do dia" });
  });

  it("cargo novo num canal somente-leitura não acende o “Salvar”", () => {
    montar(
      { kind: "edit-channel", channelId: "geral" },
      { canais: [canal("geral", "cat1", { readOnlyForRoleIds: ["base"] }), canal("avisos", "cat1")] },
    );
    mudar((r) => ({
      communities: { [C]: { ...comunidade, roleIds: [...comunidade.roleIds, "zeta"] } },
      roles: { ...r.roles, zeta: cargo("zeta", "Zeta", 1.5, []) },
    }));
    expect(botao("Salvar alterações").disabled).toBe(true);
  });

  it("canal levado a uma categoria restrita: salvar a permissão que mudei não reabre o canal", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    mudar((r) => ({ categories: { ...r.categories, cat2: { ...r.categories["cat2"]!, overwrites: [{ roleId: "base", allow: [], deny: ["send_messages"] }] } } }));
    await clicar(screen.getByRole("tab", { name: "Permissões" }));
    await clicar(botao("Adicionar cargo"));
    await clicar(screen.getByRole("menuitem", { name: "Moderação" }));
    await clicar(within(screen.getByRole("radiogroup", { name: "Enviar mensagens" })).getByRole("radio", { name: "Permitir" }));
    await clicar(screen.getByRole("tab", { name: "Visão geral" }));
    escolher("Categoria", "cat2");
    api.channelMove.mockImplementationOnce(async () => {
      mudarCanal("geral", { categoryId: "cat2" });
      return { seq: 1 };
    });
    await clicar(botao("Salvar alterações"));
    expect(screen.getByRole("tab", { name: "Permissões" }).getAttribute("aria-selected")).toBe("true");
    expect(naoSalvos()).toEqual([expect.stringContaining("Moderação")]);
    await clicar(botao("Salvar permissões"));
    expect(api.overwriteSet.mock.calls.map(([arg]) => (arg as { roleId: string }).roleId)).toEqual(["mod"]);
  });

  it("“Mover”: some a categoria escolhida, e vai para a que o campo passou a mostrar", async () => {
    montar({ kind: "move-channel", channelId: "geral" });
    escolher("Para a categoria", "vazia");
    mudar(({ categories: { vazia: _vazia, ...categories } }) => ({
      communities: { [C]: { ...comunidade, categoryIds: ["cat1", "cat2"] } },
      categories,
    }));
    expect((screen.getByLabelText("Para a categoria") as HTMLSelectElement).value).toBe("cat2");
    await clicar(botao("Mover"));
    expect(api.channelMove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ categoryId: "cat2" }));
  });
});

it("mexer em Permissões enquanto a Visão geral salva não se perde: o editor fica aberto nela", async () => {
  let responder = (_v: unknown) => {};
  api.channelUpdate.mockReturnValueOnce(new Promise((r) => (responder = r)));
  montar({ kind: "edit-channel", channelId: "geral" });
  digitar("Nome", "conversa");
  await clicar(botao("Salvar alterações"));
  await clicar(screen.getByRole("tab", { name: "Permissões" }));
  await clicar(within(screen.getByRole("radiogroup", { name: "Enviar mensagens" })).getByRole("radio", { name: "Negar" }));
  await act(async () => responder({ seq: 1 }));
  expect(useUiStore.getState().channelDialog).not.toBeNull();
  expect(botao("Salvar permissões").disabled).toBe(false);
});

describe("um link aberto de fora com algo por salvar", () => {
  it("espera a resposta: continuar fica no editor, descartar fecha e segue o link", async () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    digitar("Nome", "conversa");
    const ir = vi.fn();
    const pergunta = () => screen.getByRole("dialog", { name: "Descartar as alterações?" });

    act(() => useUiStore.getState().pedirATela(ir));
    expect(pergunta().textContent).toContain("O link que você abriu fecha esta janela.");
    await clicar(within(pergunta()).getByRole("button", { name: "Continuar editando" }));
    expect(ir).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("conversa");

    act(() => useUiStore.getState().pedirATela(ir));
    await clicar(within(pergunta()).getByRole("button", { name: "Descartar" }));
    expect(useUiStore.getState().channelDialog).toBeNull();
    expect(ir).toHaveBeenCalledTimes(1);
  });

  it("com a escrita no ar, segue quando ela termina, sem pergunta", async () => {
    let responder = (_v: unknown) => {};
    api.channelUpdate.mockReturnValueOnce(new Promise((r) => (responder = r)));
    montar({ kind: "edit-channel", channelId: "geral" });
    digitar("Nome", "conversa");
    await clicar(botao("Salvar alterações"));
    const ir = vi.fn();
    act(() => useUiStore.getState().pedirATela(ir));
    expect(screen.queryByRole("dialog", { name: "Descartar as alterações?" })).toBeNull();
    expect(ir).not.toHaveBeenCalled();
    await act(async () => responder({ seq: 1 }));
    expect(ir).toHaveBeenCalledTimes(1);
  });

  it("sem nada por salvar, o diálogo fecha e o link segue na hora", () => {
    montar({ kind: "edit-channel", channelId: "geral" });
    const ir = vi.fn();
    act(() => useUiStore.getState().pedirATela(ir));
    expect(useUiStore.getState().channelDialog).toBeNull();
    expect(ir).toHaveBeenCalledTimes(1);
  });
});
