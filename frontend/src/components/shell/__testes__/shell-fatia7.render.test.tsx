// @vitest-environment jsdom
/**
 * Plano de interface, fatia 7 (emendas de 2026-12-11): o menu do ícone do rail e o nome
 * acessível dele, o canal de voz sem host, o microfone que caiu, a recusa dentro do modal de
 * sair, a gravação na saída da chamada e o teclado em Tabs, busca e painel deslizante.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  communityLeave: vi.fn(),
}));
vi.mock("../../../ipc/api", async (original) => ({
  ...(await original<typeof import("../../../ipc/api")>()),
  api: new Proxy(
    {},
    { get: (_alvo, nome: string) => (api as Record<string, unknown>)[nome] ?? vi.fn(async () => null) },
  ),
}));
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  marcarComunidadeLida: vi.fn(),
  sincronizarComunidades: vi.fn(async () => undefined),
}));
const gravacao = vi.hoisted(() => ({ emCurso: false }));
vi.mock("../../../live/gravacao", async (original) => ({
  ...(await original<typeof import("../../../live/gravacao")>()),
  gravacaoEmCurso: () => gravacao.emCurso,
}));

import type { Channel, Community, Role } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { marcarComunidadeLida } from "../../../live/sincronizacao";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { useUiStore } from "../../../store/uiStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { AMOSTRAS_DE_AVATAR } from "../../../lib/amostrasDeCor";
import { ColorPicker } from "../../ui/ColorPicker";
import { SlidePanel } from "../../ui/SlidePanel";
import { Tabs } from "../../ui/Tabs";
import { LeaveVoiceConfirm } from "../../../features/voice/LeaveVoiceConfirm";
import { useLeaveVoiceGuard } from "../../../features/voice/leaveGuard";
import { SairDaComunidadeModal } from "../../../features/settings/SairDaComunidadeModal";
import { ChannelListItem } from "../ChannelListItem";
import { CommunityIcon } from "../CommunityIcon";
import { UserBar } from "../UserBar";

const C = "c1";
const EU = "aa".repeat(32);
const CARGO = { id: "r1", communityId: C, name: "Membro", position: 1, permissions: ["create_invite"] } as unknown as Role;

function comunidade(extra: Record<string, unknown> = {}): Community {
  return {
    id: C,
    name: "Clã Teste",
    iconColor: "accent",
    isFounder: false,
    categoryIds: ["cat1"],
    memberCount: 3,
    connection: { status: "connected", peers: 2 },
    ...extra,
  } as unknown as Community;
}
const texto = { id: "ch1", communityId: C, categoryId: "cat1", type: "text", name: "geral", unreadCount: 0, pendingMentions: 0, muted: false } as Channel;
const voz = { id: "v1", communityId: C, categoryId: "cat1", type: "voice", name: "sala", unreadCount: 0, pendingMentions: 0, muted: false, maxParticipants: 10 } as unknown as Channel;

const inicial = {
  comunidade: useCommunityStore.getState(),
  ui: useUiStore.getState(),
  ajustes: useSettingsStore.getState(),
  voz: useVoiceStore.getState(),
  identidade: useIdentityStore.getState(),
};

function montar(c: Community, canais: Channel[] = [texto, voz], cargos: string[] = []) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: c },
      order: [C],
      categories: { cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: canais.map((x) => x.id) } as never },
      channels: Object.fromEntries(canais.map((x) => [x.id, x])),
      roles: { [CARGO.id]: CARGO },
      membersByCommunity: {
        [C]: [{ identityId: EU, communityId: C, displayName: "Ana", handle: "@aaaa-aaaa", avatarColor: "accent", roleIds: cargos, joinedAt: "", presence: "online", banned: false }] as never,
      },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  });
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  useSettingsStore.setState(inicial.ajustes, true);
  useVoiceStore.setState(inicial.voz, true);
  useIdentityStore.setState(inicial.identidade, true);
  vi.mocked(marcarComunidadeLida).mockClear();
  api.communityLeave.mockReset();
  gravacao.emCurso = false;
});
afterEach(cleanup);

function abrirMenu(c: Community, onOpenSettings = vi.fn()) {
  render(<CommunityIcon community={c} active={false} onSelect={() => {}} onOpenSettings={onOpenSettings} />);
  fireEvent.contextMenu(screen.getByRole("button", { name: /Clã Teste/ }), { clientX: 10, clientY: 10 });
  const menu = screen.getByRole("menu", { name: "Ações de Clã Teste" });
  const itens = Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')).map(
    (i) => i.textContent ?? "",
  );
  return { menu, itens, onOpenSettings };
}

describe("§8 1.1 — o menu do ícone da comunidade", () => {
  it("lida, membro sem convite: notificações, configurações e sair, nesta ordem", () => {
    montar(comunidade());
    const { itens } = abrirMenu(comunidade());
    expect(itens).toEqual([
      "Notificar todas as mensagens",
      "Notificar só menções",
      "Não notificar",
      "Configurações da comunidade",
      "Sair da comunidade",
    ]);
  });

  it("com não-lida, \"Marcar como lida\" vem primeiro e marca a comunidade", () => {
    montar(comunidade(), [{ ...texto, unreadCount: 2 }, voz]);
    const { menu } = abrirMenu(comunidade());
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Marcar como lida" }));
    expect(marcarComunidadeLida).toHaveBeenCalledWith(C);
  });

  it("o nível marcado é o de 3.1, e escolher outro grava", () => {
    montar(comunidade());
    useSettingsStore.setState({ notificationByCommunity: { [C]: "mentions" } });
    const { menu } = abrirMenu(comunidade());
    expect(within(menu).getByRole("menuitemradio", { name: "Notificar só menções" }).getAttribute("aria-checked")).toBe("true");
    expect(within(menu).getByRole("menuitemradio", { name: "Não notificar" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Não notificar" }));
    expect(useSettingsStore.getState().notificationByCommunity[C]).toBe("none");
  });

  it("com as notificações desligadas em 3.1, o grupo some", () => {
    montar(comunidade());
    useSettingsStore.setState({ notificationsEnabled: false });
    expect(abrirMenu(comunidade()).itens.some((t) => t.startsWith("Notificar"))).toBe(false);
  });

  it("com create_invite, \"Convidar pessoas\" abre as configurações no convite", () => {
    montar(comunidade(), [texto, voz], [CARGO.id]);
    const { menu, onOpenSettings } = abrirMenu(comunidade());
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Convidar pessoas" }));
    expect(onOpenSettings).toHaveBeenCalledWith("convite");
  });

  it("quem criou também pode sair: a comunidade continua sem a pessoa", () => {
    montar(comunidade({ isFounder: true }));
    expect(abrirMenu(comunidade({ isFounder: true })).itens).toContain("Sair da comunidade");
  });

  it("a histórica fica só com configurações", () => {
    const encerrada = comunidade({ endedAt: "2026-12-01T00:00:00.000Z" });
    montar(encerrada, [{ ...texto, unreadCount: 2 }]);
    expect(abrirMenu(encerrada).itens).toEqual(["Configurações da comunidade"]);
  });

  it("sair abre o modal de 3.1b", () => {
    montar(comunidade());
    const { menu } = abrirMenu(comunidade());
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Sair da comunidade" }));
    expect(screen.getByRole("dialog", { name: "Sair de Clã Teste?" })).toBeTruthy();
  });
});

describe("§8 1.1 — o nome acessível do ícone diz o que o desenho diz", () => {
  it("não ter mais ninguém online e as menções entram no nome", () => {
    const fora = comunidade({ connection: { status: "alone", peers: 0 } });
    montar(fora, [{ ...texto, unreadCount: 1, pendingMentions: 2 }]);
    render(<CommunityIcon community={fora} active={false} onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: "Clã Teste, ninguém mais online, 2 menções pendentes" })).toBeTruthy();
  });

  it("não-lida sem menção diz \"mensagens não lidas\"", () => {
    montar(comunidade(), [{ ...texto, unreadCount: 1 }]);
    render(<CommunityIcon community={comunidade()} active={false} onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: "Clã Teste, mensagens não lidas" })).toBeTruthy();
  });
});

describe("§8 1.1 — a sala de voz da comunidade parada", () => {
  it("fica desligada, com o motivo, e o clique não entra", () => {
    montar(comunidade({ connection: { status: "elsewhere", peers: 0 } }));
    const entrar = vi.fn();
    render(<ChannelListItem channel={voz} active={false} onJoinVoice={entrar} />);
    const linha = screen.getByRole("button", { name: (n) => n.includes("sala") && !n.startsWith("Opções") });
    expect(linha.getAttribute("aria-disabled")).toBe("true");
    expect(linha.textContent).toContain("Você está usando esta conta em outro computador");
    fireEvent.click(linha);
    expect(entrar).not.toHaveBeenCalled();
  });

  it("sem mais ninguém online, entra e espera", () => {
    montar(comunidade({ connection: { status: "alone", peers: 0 } }));
    const entrar = vi.fn();
    render(<ChannelListItem channel={voz} active={false} onJoinVoice={entrar} />);
    fireEvent.click(screen.getByRole("button", { name: (n) => n.includes("sala") && !n.startsWith("Opções") }));
    expect(entrar).toHaveBeenCalled();
  });
});

describe("o microfone que caiu aparece fora da grade", () => {
  it("o botão de microfone da barra de usuário diz o porquê", () => {
    montar(comunidade());
    useIdentityStore.setState({
      identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
    });
    useVoiceStore.setState({ erroDeMicrofone: "O microfone foi desconectado." });
    render(<UserBar />);
    expect(screen.getByRole("button", { name: /O microfone foi desconectado\./ })).toBeTruthy();
  });
});

describe("§10 3.1b — a recusa de sair aparece dentro do modal", () => {
  it("o modal continua aberto com o motivo", async () => {
    api.communityLeave.mockRejectedValue(new IpcCommandError({ code: "E_STORAGE_FULL", message: "x" }));
    const saiu = vi.fn();
    render(<SairDaComunidadeModal community={comunidade()} onClose={() => {}} onSaiu={saiu} />);
    const modal = screen.getByRole("dialog", { name: "Sair de Clã Teste?" });
    await act(async () => {
      fireEvent.click(within(modal).getByRole("button", { name: "Sair da comunidade" }));
    });
    expect(within(modal).getByRole("alert").textContent).not.toBe("");
    expect(saiu).not.toHaveBeenCalled();
  });
});

describe("§9 2.3 — sair gravando pede confirmação", () => {
  function Sair() {
    const guard = useLeaveVoiceGuard();
    return (
      <>
        <button type="button" onClick={guard.requestLeave}>
          sair
        </button>
        <LeaveVoiceConfirm guard={guard} />
      </>
    );
  }

  it("gravando: pergunta, e o texto diz que a gravação é descartada", () => {
    const leave = vi.fn();
    useVoiceStore.setState({ leave });
    gravacao.emCurso = true;
    render(<Sair />);
    fireEvent.click(screen.getByRole("button", { name: "sair" }));
    expect(leave).not.toHaveBeenCalled();
    const modal = screen.getByRole("dialog", { name: "Sair da chamada?" });
    expect(modal.textContent).toContain("A gravação em andamento será descartada");
    fireEvent.click(within(modal).getByRole("button", { name: "Sair e descartar" }));
    expect(leave).toHaveBeenCalled();
  });

  it("sem gravar nem compartilhar, sai direto", () => {
    const leave = vi.fn();
    useVoiceStore.setState({ leave });
    render(<Sair />);
    fireEvent.click(screen.getByRole("button", { name: "sair" }));
    expect(leave).toHaveBeenCalled();
  });
});

describe("§6 — teclado nos componentes", () => {
  const ABAS = [
    { id: "a", label: "Geral" },
    { id: "b", label: "Cargos" },
    { id: "c", label: "Moderação" },
  ];

  it("Tabs: uma parada de Tab; setas e Home/End andam e ativam", () => {
    const escolher = vi.fn();
    render(<Tabs items={ABAS} activeId="a" onSelect={escolher} />);
    const abas = screen.getAllByRole("tab");
    expect(abas.map((a) => a.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.keyDown(abas[0]!, { key: "ArrowDown" });
    expect(escolher).toHaveBeenLastCalledWith("b", "teclado");
    expect(document.activeElement).toBe(abas[1]);
    fireEvent.keyDown(abas[0]!, { key: "ArrowUp" });
    expect(escolher).toHaveBeenLastCalledWith("c", "teclado");
    fireEvent.keyDown(abas[0]!, { key: "End" });
    expect(escolher).toHaveBeenLastCalledWith("c", "teclado");
    fireEvent.click(abas[1]!);
    expect(escolher).toHaveBeenLastCalledWith("b", "clique");
  });

  it("Tabs horizontais andam com esquerda e direita, e a aba controla o painel", () => {
    const escolher = vi.fn();
    render(<Tabs items={ABAS} activeId="b" onSelect={escolher} orientation="horizontal" idBase="x" />);
    const abas = screen.getAllByRole("tab");
    fireEvent.keyDown(abas[1]!, { key: "ArrowRight" });
    expect(escolher).toHaveBeenLastCalledWith("c", "teclado");
    fireEvent.keyDown(abas[1]!, { key: "ArrowDown" });
    expect(escolher).toHaveBeenCalledTimes(1);
    expect(abas[1]!.getAttribute("aria-controls")).toBe("x-painel");
    expect(abas[1]!.id).toBe("x-aba-b");
  });

  it("painel deslizante: o foco entra ao abrir e volta ao gatilho ao fechar", () => {
    function Teste({ aberto }: { aberto: boolean }) {
      return (
        <>
          <button type="button">gatilho</button>
          {aberto && (
            <SlidePanel title="Membros" onClose={() => {}}>
              <p>conteúdo</p>
            </SlidePanel>
          )}
        </>
      );
    }
    const { rerender } = render(<Teste aberto={false} />);
    const gatilho = screen.getByRole("button", { name: "gatilho" });
    gatilho.focus();
    rerender(<Teste aberto />);
    expect(document.activeElement).toBe(screen.getByRole("complementary", { name: "Membros" }));
    rerender(<Teste aberto={false} />);
    expect(document.activeElement).toBe(gatilho);
  });
});

describe("§6 — o seletor de cor fala além da cor", () => {
  it("a área diz saturação e brilho; o hex inválido diz o formato", () => {
    render(
      <ColorPicker
        label="Cor do avatar"
        amostras={AMOSTRAS_DE_AVATAR}
        value={{ tipo: "livre", hex: "#ff0000" }}
        onChange={() => {}}
      />,
    );
    if (screen.queryByRole("slider", { name: "Saturação e brilho" }) === null)
      fireEvent.click(screen.getByRole("button", { name: "Cor personalizada" }));
    expect(screen.getByRole("slider", { name: "Saturação e brilho" }).getAttribute("aria-valuetext")).toBe(
      "Saturação 100%, brilho 100%",
    );
    const hex = screen.getByRole("textbox");
    fireEvent.change(hex, { target: { value: "#12" } });
    expect(hex.getAttribute("aria-invalid")).toBe("true");
    const erro = document.getElementById(hex.getAttribute("aria-describedby")!);
    expect(erro?.textContent).toContain("seis dígitos hexadecimais");
  });
});
