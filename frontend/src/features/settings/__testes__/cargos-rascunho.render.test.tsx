// @vitest-environment jsdom
/**
 * `frontend.md` §10 3.2 e §11 D13 — o que se mexe em Cargos não se perde sozinho, nada é criado
 * antes de "Criar cargo", excluir diz o que se perde, e a ordem só muda para onde o núcleo aceita.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  roleCreate: vi.fn(async (_arg: unknown): Promise<unknown> => ({ roleId: "criado", seq: 1 })),
  roleUpdate: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  roleDelete: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  roleMove: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  communityUpdate: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
}));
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

import type { Community, Member, Permission, Role } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { motivoDaRecusa } from "../../../live/recusas";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useToastStore } from "../../../store/toastStore";
import { CommunitySettings } from "../CommunitySettings";
import { destinoNaFresta, frestaNoPonto } from "../ordemDosCargos";

const C = "c1";
const EU = "aa".repeat(32);
const TODAS: Permission[] = ["manage_community", "manage_roles", "send_messages", "kick_members", "pin_messages"];
const cargo = (id: string, name: string, position: number, extra: Partial<Role> = {}): Role => ({
  id, name, position, color: "role-blue", permissions: [], mentionable: false, memberCount: 1, ...extra,
});
const CARGOS = [
  cargo("fundadora", "Fundadora", 5, { isFounder: true, permissions: TODAS }),
  cargo("admin", "Administração", 4, { permissions: TODAS }),
  cargo("mod", "Moderação", 3, { permissions: ["send_messages"] }),
  cargo("apoio", "Apoio", 2),
  cargo("membros", "Membros", 1, { isDefault: true, permissions: ["send_messages"] }),
];
const pessoa = (id: string, displayName: string, roleIds: string[]) =>
  ({ identityId: id, communityId: C, displayName, handle: "@x", avatarColor: "accent", roleIds, joinedAt: "", presence: "online", banned: false }) as Member;
const comunidade = {
  id: C, name: "Oficina", description: "", iconColor: "accent", isHostedByMe: false, memberCount: 3,
  categoryIds: [], roleIds: CARGOS.map((r) => r.id), connectionHealth: { hostStatus: "online" },
} as unknown as Community;

const inicial = { comunidade: useCommunityStore.getState(), toast: useToastStore.getState() };
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useToastStore.setState(inicial.toast, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      order: [C],
      roles: Object.fromEntries(CARGOS.map((r) => [r.id, r])),
      membersByCommunity: { [C]: [pessoa(EU, "Ana", ["admin", "membros"]), pessoa("b1", "Bia", ["mod", "membros"]), pessoa("c1", "Caio", ["mod", "membros"])] },
      euId: EU,
    },
  });
  for (const f of Object.values(api)) f.mockClear();
});
afterEach(cleanup);

const aba = (nome: string) => fireEvent.click(screen.getByRole("tab", { name: nome }));
const botao = (name: string | RegExp) => screen.getAllByRole("button", { name }).at(-1) as HTMLButtonElement;
const nome = () => screen.getByLabelText("Nome do cargo") as HTMLInputElement;
const linha = (id: string) => document.querySelector<HTMLButtonElement>(`[data-cargo="${id}"]`)!;
const clicar = async (alvo: HTMLElement) => {
  await act(async () => {
    fireEvent.click(alvo);
  });
};
function abrir() {
  const onClose = vi.fn();
  render(<CommunitySettings community={comunidade} onClose={onClose} />);
  aba("Cargos");
  return onClose;
}

describe("o cargo novo", () => {
  it("nada é criado até \"Criar cargo\", e um clique cria tudo de uma vez", async () => {
    abrir();
    await clicar(botao("Novo cargo"));
    expect(nome().value).toBe("");
    expect(api.roleCreate).not.toHaveBeenCalled();

    // Sem nome, o botão diz o que falta em vez de ficar mudo.
    await clicar(botao("Criar cargo"));
    expect(screen.getByRole("alert").textContent).toBe("O cargo precisa de um nome");
    expect(document.activeElement).toBe(nome());
    expect(api.roleCreate).not.toHaveBeenCalled();

    fireEvent.change(nome(), { target: { value: "  Equipe   da feira " } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Fixar mensagens" }));
    await clicar(botao("Criar cargo"));
    expect(api.roleCreate).toHaveBeenCalledTimes(1);
    expect(api.roleCreate.mock.calls[0]![0]).toMatchObject({
      communityId: C, name: "Equipe da feira", permissions: ["pin_messages"], mentionable: false,
    });
    expect(useToastStore.getState().toasts.at(-1)?.message).toBe("Cargo “Equipe da feira” criado");
    expect(linha("novo")).toBeNull();
  });

  it("some da lista se nada foi preenchido, e fica se foi", async () => {
    abrir();
    await clicar(botao("Novo cargo"));
    await clicar(linha("mod"));
    expect(linha("novo")).toBeNull();
    await clicar(botao("Novo cargo"));
    fireEvent.change(nome(), { target: { value: "Imprensa" } });
    await clicar(linha("mod"));
    expect(linha("novo").textContent).toContain("Imprensa");
    // Nasce logo acima do cargo base (§19.9).
    expect([...document.querySelectorAll("[data-cargo]")].map((b) => b.getAttribute("data-cargo"))).toEqual([
      "fundadora", "admin", "mod", "apoio", "novo", "membros",
    ]);
  });

  it("a recusa fica no editor, com o que foi preenchido", async () => {
    api.roleCreate.mockRejectedValueOnce(new IpcCommandError({ code: "E_LIMIT_EXCEEDED", message: "" } as never));
    abrir();
    await clicar(botao("Novo cargo"));
    fireEvent.change(nome(), { target: { value: "Imprensa" } });
    await clicar(botao("Criar cargo"));
    expect(screen.getByRole("alert").textContent).toBe(motivoDaRecusa("E_LIMIT_EXCEEDED"));
    expect(nome().value).toBe("Imprensa");
  });
});

it("salvar um cargo que outra pessoa acabou de excluir diz que ele não existe mais", async () => {
  api.roleUpdate.mockRejectedValueOnce(new IpcCommandError({ code: "E_NOT_FOUND", message: "" } as never));
  abrir();
  await clicar(linha("apoio"));
  fireEvent.change(nome(), { target: { value: "Apoio técnico" } });
  await clicar(botao("Salvar alterações"));
  expect(screen.getByRole("alert").textContent).toBe("Esse cargo não existe mais.");
});

describe("o que está por salvar", () => {
  it("resiste a trocar de cargo e de aba, e a lista mostra onde está", async () => {
    abrir();
    await clicar(linha("mod"));
    fireEvent.change(nome(), { target: { value: "Equipe" } });
    await clicar(linha("apoio"));
    expect(nome().value).toBe("Apoio");
    expect(within(linha("mod")).getByText("Alterações não salvas")).toBeTruthy();
    aba("Geral");
    aba("Cargos");
    await clicar(linha("mod"));
    expect(nome().value).toBe("Equipe");
  });

  it("fechar pergunta, dizendo onde; continuar não perde nada, descartar fecha", async () => {
    const onClose = abrir();
    await clicar(linha("mod"));
    fireEvent.change(nome(), { target: { value: "Equipe" } });
    aba("Geral");
    fireEvent.change(screen.getByLabelText("Nome da comunidade"), { target: { value: "Oficina nova" } });
    await clicar(botao("Fechar configurações"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("O que você mudou na identidade da comunidade e no cargo Moderação ainda não foi salvo.")).toBeTruthy();
    await clicar(botao("Continuar editando"));
    expect((screen.getByLabelText("Nome da comunidade") as HTMLInputElement).value).toBe("Oficina nova");
    await clicar(botao("Fechar configurações"));
    await clicar(botao("Descartar"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("espaço sobrando não é alteração: fecha direto", async () => {
    const onClose = abrir();
    await clicar(linha("mod"));
    fireEvent.change(nome(), { target: { value: "Moderação  " } });
    expect(botao("Salvar alterações").disabled).toBe(true);
    await clicar(botao("Fechar configurações"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("salvar manda só o que eu mexi: o que outra pessoa mudou no cargo continua valendo", async () => {
    abrir();
    await clicar(linha("mod"));
    fireEvent.click(screen.getByRole("switch", { name: "Mencionável" }));
    act(() =>
      useCommunityStore.setState((s) => ({
        remote: { ...s.remote, roles: { ...s.remote.roles, mod: { ...CARGOS[2]!, name: "Guardiões" } } },
      })),
    );
    expect(nome().value).toBe("Guardiões");
    await clicar(botao("Salvar alterações"));
    expect(api.roleUpdate).toHaveBeenCalledWith({ communityId: C, roleId: "mod", mentionable: true });
  });
});

describe("excluir um cargo", () => {
  it("diz quem perde o quê, e a recusa aparece ali mesmo", async () => {
    api.roleDelete.mockRejectedValueOnce(new IpcCommandError({ code: "E_HIERARCHY", message: "" } as never));
    abrir();
    await clicar(linha("mod"));
    await clicar(botao("Excluir cargo"));
    const dialogo = screen.getByRole("dialog", { name: "Excluir o cargo Moderação?" });
    expect(dialogo.textContent).toContain("2 pessoas perdem este cargo e o que ele permite. Elas continuam na comunidade.");
    await clicar(botao("Excluir cargo"));
    expect(within(dialogo).getByRole("alert").textContent).toBe(motivoDaRecusa("E_HIERARCHY"));

    await clicar(botao("Excluir cargo"));
    expect(screen.queryByRole("dialog", { name: "Excluir o cargo Moderação?" })).toBeNull();
    // O vizinho de baixo toma o lugar, em vez de a tela pular para o Fundador.
    await waitFor(() => expect(linha("apoio").getAttribute("aria-current")).toBe("true"));
  });
});

describe("a ordem dos cargos", () => {
  it("a seta anda pela lista, que é uma parada de Tab só", async () => {
    abrir();
    expect([...document.querySelectorAll("[data-cargo]")].filter((b) => (b as HTMLElement).tabIndex === 0)).toHaveLength(1);
    // Abre no primeiro cargo que dá para mexer, e não no Fundador.
    expect(linha("mod").getAttribute("aria-current")).toBe("true");
    linha("mod").focus();
    fireEvent.keyDown(linha("mod"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(linha("apoio"));
    expect(nome().value).toBe("Apoio");
  });

  it("solta só entre o meu topo e o cargo base, e uma fresta colada no próprio cargo não muda nada", () => {
    const para = (id: string, fresta: number) => destinoNaFresta(CARGOS, id, fresta, 4);
    expect(para("apoio", 2)).toBe(2);
    expect(para("mod", 4)).toBe(3);
    expect(para("apoio", 1)).toBeNull();
    expect(para("mod", 5)).toBeNull();
    expect(para("mod", 2)).toBeNull();
    expect(para("mod", 3)).toBeNull();
  });

  it("a fresta vem das linhas como estão na tela, e não de uma altura decorada", () => {
    const linhas = [0, 40, 80].map((top) => ({ top, height: 36 }));
    expect(frestaNoPonto(linhas, 10)).toBe(0);
    expect(frestaNoPonto(linhas, 30)).toBe(1);
    expect(frestaNoPonto(linhas, 97)).toBe(2);
    expect(frestaNoPonto(linhas, 300)).toBe(3);
  });
});
describe("o que acontece enquanto a escrita está no ar", () => {
  function noAr(op: { mockReturnValueOnce: (p: Promise<unknown>) => unknown }) {
    let responder = (_v: unknown) => {};
    let recusar = (_e: unknown) => {};
    op.mockReturnValueOnce(new Promise((r, x) => { responder = r; recusar = x; }));
    return { responder: (v: unknown) => act(async () => responder(v)), recusar: (e: unknown) => act(async () => recusar(e)) };
  }
  const caixa = (n: string) => screen.getByRole("checkbox", { name: n }) as HTMLInputElement;
  const nascer = () =>
    useCommunityStore.setState((s) => ({
      remote: {
        ...s.remote,
        communities: { [C]: { ...comunidade, roleIds: [...comunidade.roleIds, "criado"] } },
        roles: { ...s.remote.roles, criado: cargo("criado", "Imprensa", 2) },
      },
    }));

  it("a permissão marcada nesse meio-tempo continua por salvar", async () => {
    const op = noAr(api.roleUpdate);
    abrir();
    await clicar(linha("apoio"));
    fireEvent.change(nome(), { target: { value: "Apoio técnico" } });
    await clicar(botao("Salvar alterações"));
    fireEvent.click(caixa("Fixar mensagens"));
    await op.responder({ seq: 1 });
    expect(caixa("Fixar mensagens").checked).toBe(true);
    expect(botao(/^Salvar alterações/).disabled).toBe(false);
  });

  it("no cargo que estava nascendo também, e ele abre com o que falta", async () => {
    const op = noAr(api.roleCreate);
    abrir();
    await clicar(botao("Novo cargo"));
    fireEvent.change(nome(), { target: { value: "Imprensa" } });
    await clicar(botao("Criar cargo"));
    fireEvent.click(caixa("Fixar mensagens"));
    act(nascer);
    await op.responder({ roleId: "criado", seq: 1 });
    expect(nome().value).toBe("Imprensa");
    expect(caixa("Fixar mensagens").checked).toBe(true);
    expect(document.activeElement).toBe(linha("criado"));
  });

  it("a descrição da comunidade digitada depois do clique não some", async () => {
    const op = noAr(api.communityUpdate);
    render(<CommunitySettings community={comunidade} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Nome da comunidade"), { target: { value: "Oficina nova" } });
    await clicar(botao("Salvar alterações"));
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Marcenaria" } });
    await op.responder({ seq: 1 });
    expect((screen.getByLabelText("Descrição") as HTMLTextAreaElement).value).toBe("Marcenaria");
  });

  it("a recusa de um cargo fica no editor dele, e só o botão dele gira", async () => {
    const op = noAr(api.roleUpdate);
    abrir();
    await clicar(linha("apoio"));
    fireEvent.change(nome(), { target: { value: "Apoio técnico" } });
    await clicar(botao("Salvar alterações"));
    await clicar(linha("mod"));
    expect(botao(/^Salvar alterações/).getAttribute("aria-busy")).toBeNull();
    await op.recusar(new IpcCommandError({ code: "E_HIERARCHY", message: "" } as never));
    expect(screen.queryByRole("alert")).toBeNull();
    await clicar(linha("apoio"));
    expect(screen.getByRole("alert").textContent).toBe(motivoDaRecusa("E_HIERARCHY"));
    expect(nome().value).toBe("Apoio técnico");
  });

  it("o cargo criado não puxa de volta quem já foi a outro", async () => {
    const op = noAr(api.roleCreate);
    abrir();
    await clicar(botao("Novo cargo"));
    fireEvent.change(nome(), { target: { value: "Imprensa" } });
    await clicar(botao("Criar cargo"));
    await clicar(linha("mod"));
    act(nascer);
    await op.responder({ roleId: "criado", seq: 1 });
    expect(nome().value).toBe("Moderação");
  });

  it("fechar espera a resposta, em vez de perguntar o que já foi enviado", async () => {
    const op = noAr(api.communityUpdate);
    const onClose = vi.fn();
    render(<CommunitySettings community={comunidade} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("Nome da comunidade"), { target: { value: "Oficina nova" } });
    await clicar(botao("Salvar alterações"));
    await clicar(botao("Fechar configurações"));
    expect(screen.queryByRole("dialog", { name: "Descartar as alterações?" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await op.responder({ seq: 1 });
    await clicar(botao("Fechar configurações"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

it("cargo excluído por outra pessoa: diz qual, e não troca de cargo calado", async () => {
  abrir();
  await clicar(linha("apoio"));
  fireEvent.change(nome(), { target: { value: "Apoio técnico" } });
  act(() =>
    useCommunityStore.setState((s) => {
      const { apoio: _apoio, ...roles } = s.remote.roles;
      return { remote: { ...s.remote, roles, communities: { [C]: { ...comunidade, roleIds: comunidade.roleIds.filter((r) => r !== "apoio") } } } };
    }),
  );
  expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual(["O cargo Apoio foi excluído por outra pessoa"]);
  expect(document.activeElement).toBe(document.querySelector("[data-cargo][aria-current='true']"));
});

it("descartar o cargo novo devolve o foco à lista", async () => {
  abrir();
  await clicar(botao("Novo cargo"));
  await clicar(botao("Descartar"));
  expect(document.activeElement).toBe(document.querySelector("[data-cargo][aria-current='true']"));
});

it("na janela estreita, abrir um cargo esconde a lista e leva o foco a “Todos os cargos”", async () => {
  abrir();
  // O jsdom não desenha: a linha se diz escondida, e ainda com o foco, como no navegador.
  HTMLElement.prototype.checkVisibility = function () {
    return this.dataset["cargo"] === undefined;
  };
  try {
    linha("mod").focus();
    await clicar(linha("mod"));
    expect(document.activeElement).toBe(document.querySelector("[data-voltar-aos-cargos]"));
  } finally {
    delete (HTMLElement.prototype as Partial<HTMLElement>).checkVisibility;
  }
});
