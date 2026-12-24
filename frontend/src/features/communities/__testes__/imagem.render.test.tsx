// @vitest-environment jsdom
/**
 * Imagem da comunidade (emenda de 2026-12-24, `backend-v2.md` §6.4.2): escolhida ao criar ou nas
 * Configurações, onde é mais um campo do rascunho, e desenhada no rail no lugar das iniciais.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  communityUpdate: vi.fn(async (_arg: unknown): Promise<unknown> => ({ seq: 1 })),
  avatarImage: vi.fn(async (_id: string): Promise<{ base64: string }> => ({ base64: "U0FMVkE=" })),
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

import { CommunityIcon } from "../../../components/shell/CommunityIcon";
import { Avatar } from "../../../components/ui/Avatar";
import type { Community, Member, Role } from "../../../domain/types";
import type { CommunityListItem } from "../../../ipc/dto";
import { comunidade as adaptar } from "../../../live/adaptadores";
import { useSessao } from "../../../live/sessao";
import { limparCacheDeAvatares } from "../../../store/avatarStore";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useUiStore } from "../../../store/uiStore";
import { CommunitySettings } from "../../settings/CommunitySettings";
import { mudancasDaIdentidade } from "../../settings/rascunhosDaComunidade";
import { CreateCommunityModal } from "../CreateCommunityModal";

const C = "c1";
const EU = "aa".repeat(32);
const ID = "f".repeat(64);
/** `RIFF····WEBP`: o que o codificador devolve, em bytes e em base64. */
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const EM_BASE64 = "UklGRgQAAABXRUJQ";

const base = {
  id: C, name: "Oficina", iconColor: "role-blue", isHostedByMe: true, memberCount: 1,
  categoryIds: [], roleIds: ["fundadora"], connectionHealth: { hostStatus: "online" },
} as unknown as Community;

const inicial = {
  comunidade: useCommunityStore.getState(),
  sessao: useSessao.getState(),
  ui: useUiStore.getState(),
};
const criar = vi.fn();

function entrar(community: Community) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: community },
      order: [C],
      roles: { fundadora: { id: "fundadora", name: "Fundadora", position: 1, color: "role-gold", permissions: ["manage_community"], mentionable: false, memberCount: 1, isFounder: true } as Role },
      membersByCommunity: { [C]: [{ identityId: EU, communityId: C, displayName: "Ana", handle: "@a", avatarColor: "accent", roleIds: ["fundadora"], joinedAt: "", presence: "online", banned: false } as Member] },
      euId: EU,
    },
  });
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  criar.mockReset().mockResolvedValue({ communityId: "nova", defaultChannelId: "geral" });
  useSessao.setState({ ...inicial.sessao, criarComunidade: criar }, true);
  limparCacheDeAvatares();
  api.communityUpdate.mockClear();
  api.avatarImage.mockClear();
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 300, height: 200, close: vi.fn() })));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = () => ({ drawImage: vi.fn() });
      convertToBlob = async () => ({ arrayBuffer: async () => WEBP.buffer });
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const botao = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const fotos = () => [...document.querySelectorAll("img")].map((i) => i.getAttribute("src"));
const clicar = async (alvo: HTMLElement) => {
  await act(async () => {
    fireEvent.click(alvo);
  });
};

async function escolherImagem(rotulo = "Escolher imagem") {
  await clicar(botao(rotulo));
  const modal = within(screen.getByRole("dialog", { name: "Imagem da comunidade" }));
  fireEvent.change(modal.getByLabelText("Arquivo da imagem"), { target: { files: [new File(["x"], "logo.png")] } });
  await modal.findByRole("img", { name: /Prévia da imagem/ });
  await clicar(modal.getByRole("button", { name: "Usar" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Imagem da comunidade" })).toBeNull());
}

describe("ao criar", () => {
  it("a imagem escolhida aparece na prévia e vai no comando", async () => {
    render(<CreateCommunityModal />);
    fireEvent.change(screen.getByLabelText("Nome da comunidade"), { target: { value: "Oficina" } });
    await escolherImagem();
    expect(fotos()).toEqual([`data:image/webp;base64,${EM_BASE64}`]);
    expect(criar).not.toHaveBeenCalled();
    await clicar(botao("Criar e virar host"));
    expect(criar.mock.calls[0]![0]).toMatchObject({ name: "Oficina", iconImage: EM_BASE64 });
  });

  it("removida antes de criar, não vai", async () => {
    render(<CreateCommunityModal />);
    fireEvent.change(screen.getByLabelText("Nome da comunidade"), { target: { value: "Oficina" } });
    await escolherImagem();
    await clicar(botao("Remover imagem"));
    expect(fotos()).toEqual([]);
    await clicar(botao("Criar e virar host"));
    expect(criar.mock.calls[0]![0]).not.toHaveProperty("iconImage");
  });

  it("só com a imagem, fechar já pergunta antes de descartar", async () => {
    render(<CreateCommunityModal />);
    await escolherImagem();
    await clicar(botao("Cancelar"));
    expect(screen.getByRole("dialog", { name: "Descartar esta comunidade?" })).toBeTruthy();
  });
});

describe("nas Configurações", () => {
  it("escolher não salva nada até \"Salvar alterações\"", async () => {
    entrar(base);
    render(<CommunitySettings community={base} onClose={vi.fn()} />);
    expect(botao("Salvar alterações").disabled).toBe(true);
    await escolherImagem();
    expect(api.communityUpdate).not.toHaveBeenCalled();
    await clicar(botao("Salvar alterações"));
    expect(api.communityUpdate).toHaveBeenCalledWith({ communityId: C, iconImage: EM_BASE64 });
  });

  it("remover a salva manda `null`; descartar a traz de volta", async () => {
    const comImagem = { ...base, iconImageId: ID };
    entrar(comImagem);
    render(<CommunitySettings community={comImagem} onClose={vi.fn()} />);
    await waitFor(() => expect(fotos()).toEqual(["data:image/webp;base64,U0FMVkE="]));

    await clicar(botao("Remover imagem"));
    expect(fotos()).toEqual([]);
    await clicar(botao("Descartar"));
    expect(fotos()).toEqual(["data:image/webp;base64,U0FMVkE="]);

    await clicar(botao("Remover imagem"));
    await clicar(botao("Salvar alterações"));
    expect(api.communityUpdate).toHaveBeenCalledWith({ communityId: C, iconImage: null });
  });

  it("escolher e desistir, sem imagem salva, não é mudança", () => {
    expect(mudancasDaIdentidade(base, { iconImage: null })).toEqual({});
    expect(mudancasDaIdentidade({ ...base, iconImageId: ID }, { iconImage: null })).toEqual({ iconImage: null });
    expect(mudancasDaIdentidade({ ...base, iconImageId: ID }, {})).toEqual({});
  });
});

describe("onde a comunidade aparece", () => {
  it("o id atravessa o adaptador", () => {
    const item = { id: C, name: "Oficina", iconColor: "1", iconImageId: ID, memberCount: 1, isHostedByMe: true, hostStatus: "online" } as unknown as CommunityListItem;
    expect(adaptar(item).iconImageId).toBe(ID);
    const { iconImageId: _, ...sem } = item;
    expect(adaptar(sem as CommunityListItem)).not.toHaveProperty("iconImageId");
  });

  it("no rail, as iniciais até os bytes chegarem e depois a imagem; o nome do botão não muda", async () => {
    const { container } = render(<CommunityIcon community={{ ...base, iconImageId: ID }} active={false} onSelect={vi.fn()} />);
    expect(container.querySelector('[data-iniciais="OF"]')).toBeTruthy();
    await waitFor(() => expect(fotos()).toEqual(["data:image/webp;base64,U0FMVkE="]));
    expect(container.querySelector("[data-iniciais]")).toBeNull();
    expect(api.avatarImage).toHaveBeenCalledWith(ID);
    expect(botao("Oficina")).toBeTruthy();
  });

  it("a imagem vale no lugar do emoji", async () => {
    const { container } = render(<Avatar name="Oficina" color="role-blue" emoji="🔧" imageId={ID} shape="squircle" />);
    expect(container.textContent).toBe("🔧");
    await waitFor(() => expect(fotos()).toHaveLength(1));
    expect(container.textContent).toBe("");
  });
});
