// @vitest-environment jsdom
/**
 * B20 — render dos controles que §131 corrigiu e declarou "seletor testado, ligação não": o
 * editor e a lista de cargos, as ações de moderação do popover de perfil, a aba de moderação e
 * a porta das abas em Configurações da comunidade.
 *
 * Os seletores (`selectCanActOnRole`, `selectLocalTopPosition`, `selectLocalPermissions`,
 * `selectCanModerate`) já têm teste de unidade. O que se prende aqui é o `disabled`, o `&&` e
 * o filtro que levam a resposta deles até o controle — foi exatamente essa ligação que faltava
 * em todos os defeitos de §131.2 e §131.3.
 *
 * A hierarquia do cenário, do topo para baixo:
 *
 *   Fundador (6) > Chefia (5) > Administração (4, minha) > Moderação (3, minha)
 *     > Veterano (2) > Membro (1, base, minha)
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";
import type { Community, Member, Permission, Role } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useModerationStore } from "../../../store/moderationStore";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  carregarMaisAuditoria: vi.fn(async () => undefined),
  sincronizarModeracao: vi.fn(async () => undefined),
  sincronizarMembros: vi.fn(async () => undefined),
}));

import { carregarMaisAuditoria } from "../../../live/sincronizacao";
import { ProfileModerationActions } from "../../members/ProfileModerationActions";
import { CommunitySettings } from "../CommunitySettings";
import { ModerationTab } from "../ModerationTab";
import { RoleEditor } from "../RoleEditor";
import type { RascunhoDeCargo } from "../rascunhosDaComunidade";
import { RoleList } from "../RoleList";
import { api } from "../../../ipc/api";
import { numeroDaCor, numeroMaisProximo } from "../../../ipc/cores";

const C = "comunidade-1";
const EU = "aa".repeat(32);
const COLEGA = "bb".repeat(32);
const FUNDADORA = "cc".repeat(32);
const VETERANA = "dd".repeat(32);

function cargo(id: string, position: number, extra: Partial<Role> = {}): Role {
  return {
    id,
    name: id,
    color: "role-blue",
    position,
    permissions: [],
    mentionable: false,
    memberCount: 1,
    ...extra,
  };
}

const CARGOS = {
  fundador: cargo("Fundador", 6, { isFounder: true, permissions: ["manage_roles", "ban_members"] }),
  chefia: cargo("Chefia", 5),
  administracao: cargo("Administração", 4, { permissions: ["manage_roles", "send_messages"] }),
  moderacao: cargo("Moderação", 3, { permissions: ["kick_members", "ban_members"] }),
  veterano: cargo("Veterano", 2, { permissions: ["timeout_members"] }),
  membro: cargo("Membro", 1, { isDefault: true, permissions: ["send_messages"] }),
} satisfies Record<string, Role>;

const comunidade: Community = {
  id: C,
  name: "Oficina",
  iconColor: "accent",
  isFounder: false,
  memberCount: 4,
  categoryIds: [],
  roleIds: Object.values(CARGOS).map((r) => r.id),
  connection: { status: "connected", peers: 2 },
} as Community;

function membro(identityId: string, displayName: string, roleIds: string[]): Member {
  return {
    identityId,
    communityId: C,
    displayName,
    handle: `@${displayName.toLowerCase()}`,
    avatarColor: "accent",
    roleIds,
    joinedAt: "2026-12-01T00:00:00.000Z",
    presence: "online",
    banned: false,
  } as Member;
}

/** Semeia a comunidade com a identidade local nos cargos dados. */
function semear(meusCargos: string[]) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      order: [C],
      roles: Object.fromEntries(Object.values(CARGOS).map((r) => [r.id, r])),
      membersByCommunity: {
        [C]: [
          membro(EU, "Ana", meusCargos),
          membro(COLEGA, "Hugo", ["Administração", "Veterano", "Membro"]),
          membro(FUNDADORA, "Flora", ["Fundador", "Membro"]),
          membro(VETERANA, "Vera", ["Veterano", "Membro"]),
        ],
      },
      euId: EU,
    },
    localRoleOverrides: {},
  });
}

const ADMIN = ["Administração", "Moderação", "Membro"];
const estadoInicial = {
  comunidade: useCommunityStore.getState(),
  moderacao: useModerationStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(estadoInicial.comunidade, true);
  useModerationStore.setState(estadoInicial.moderacao, true);
  vi.mocked(carregarMaisAuditoria).mockClear();
});
afterEach(cleanup);

/* ─── RoleEditor ──────────────────────────────────────────────────────────── */

/** O editor com o rascunho no lugar em que ele mora de verdade: em quem o renderiza. */
function EditorComRascunho({ selected, section, membros }: { selected: Role; section: string; membros: Member[] }) {
  const [rascunho, setRascunho] = useState<RascunhoDeCargo | null>(null);
  return (
    <RoleEditor
      community={comunidade}
      selected={selected}
      rascunho={rascunho ?? {}}
      onRascunho={setRascunho}
      onSalvo={() => setRascunho(null)}
      membersWithRole={membros}
      parada={null}
      emCurso={null}
      recusa={null}
      escrever={(_de, acao) => void acao()}
      mobileEditing
      section={section}
      onSelectSection={() => {}}
      onBack={() => {}}
      onCriado={() => {}}
      onDescartarNovo={() => {}}
      onExcluido={() => {}}
    />
  );
}

function editor(selected: Role, section: "permissions" | "members" = "permissions", membros: Member[] = []) {
  return render(<EditorComRascunho selected={selected} section={section} membros={membros} />);
}

function caixa(rotulo: string): HTMLInputElement {
  return screen.getByRole("checkbox", { name: rotulo }) as HTMLInputElement;
}

function chave(rotulo: string): HTMLButtonElement {
  return screen.getByRole("switch", { name: rotulo }) as HTMLButtonElement;
}

describe("RoleEditor — o que o núcleo recusa não fica oferecido (§131.2)", () => {
  it("cargo Fundador: nome, cor, mencionável e todas as permissões inertes, sem excluir", () => {
    semear(ADMIN);
    editor(CARGOS.fundador);
    expect((screen.getByLabelText("Nome") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/O cargo Fundador não é editável/)).toBeTruthy();
    expect(chave("Permitir mencionar com @").disabled).toBe(true);
    for (const rotulo of ["Enviar mensagens", "Expulsar", "Banir", "Gerenciar cargos"]) {
      expect(caixa(rotulo).disabled).toBe(true);
    }
    // §6.4.2 (emenda de 2026-12-08) — o seletor nomeia as cores; a personalizada também fica inerte.
    expect(screen.getByRole("button", { name: "Dourado" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Cor personalizada" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Excluir cargo" })).toBeNull();
  });

  it("cargo acima do meu continua legível, mas inerte e sem excluir (R-4)", () => {
    semear(ADMIN);
    editor(CARGOS.chefia);
    expect(screen.getByText(/Este cargo está acima do seu na hierarquia/)).toBeTruthy();
    expect((screen.getByLabelText("Nome") as HTMLInputElement).disabled).toBe(true);
    expect(caixa("Enviar mensagens").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Excluir cargo" })).toBeNull();
  });

  it("cargo de mesmo nível que o meu também é inerte — a comparação é estrita", () => {
    semear(ADMIN);
    editor(CARGOS.administracao);
    expect(screen.getByText(/acima do seu na hierarquia/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Excluir cargo" })).toBeNull();
  });

  it("cargo base: as permissões que R-11 proíbe ficam inertes, as outras não, e ele não se exclui", () => {
    semear(ADMIN);
    editor(CARGOS.membro);
    expect(caixa("Enviar mensagens").disabled).toBe(false);
    for (const rotulo of ["Banir", "Expulsar", "Gerenciar cargos", "Convidar pessoas", "Mencionar @everyone"]) {
      const c = caixa(rotulo);
      expect(c.disabled, rotulo).toBe(true);
    }
    expect(screen.queryByRole("button", { name: "Excluir cargo" })).toBeNull();
  });

  it("cargo subordinado: concedo só o que tenho (R-5), retiro o que já está salvo, e posso excluir", () => {
    semear(ADMIN);
    editor(CARGOS.veterano);
    // Tenho pela união de §9.2 — Expulsar vem de Moderação, não do cargo do topo.
    expect(caixa("Expulsar").disabled).toBe(false);
    expect(caixa("Gerenciar cargos").disabled).toBe(false);
    // Não tenho e não está salvo: conceder seria escalada.
    expect(caixa("Gerenciar comunidade").disabled).toBe(true);
    // Não tenho, mas JÁ está salvo no cargo: retirar não é escalada.
    expect(caixa("Aplicar timeout").checked).toBe(true);
    expect(caixa("Aplicar timeout").disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Excluir cargo" })).toBeTruthy();
  });

  it("buscar permissões preserva as marcas salvas e as alterações do rascunho", () => {
    semear(ADMIN);
    editor(CARGOS.veterano);
    const busca = screen.getByRole("searchbox", { name: "Buscar permissão" });
    fireEvent.change(busca, { target: { value: "EXPULSAR" } });
    expect(screen.queryByRole("checkbox", { name: "Aplicar timeout" })).toBeNull();
    fireEvent.click(caixa("Expulsar"));
    fireEvent.change(busca, { target: { value: "xyz" } });
    expect(screen.getByText("Nenhuma permissão encontrada")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Limpar busca" }));
    expect(caixa("Expulsar").checked).toBe(true);
    expect(caixa("Aplicar timeout").checked).toBe(true);
    expect(caixa("Gerenciar comunidade").disabled).toBe(true);
  });

  it("Salvar só habilita com o rascunho sujo", () => {
    semear(ADMIN);
    editor(CARGOS.veterano);
    const salvar = screen.getByRole("button", { name: "Salvar alterações" });
    expect(salvar.hasAttribute("disabled")).toBe(true);
    fireEvent.click(caixa("Expulsar"));
    expect(salvar.hasAttribute("disabled")).toBe(false);
  });

  it("cor personalizada (§6.4.2, emenda de 2026-12-08): o rascunho leva a livre e Salvar manda a curada mais próxima junto", async () => {
    semear(ADMIN);
    const update = vi.spyOn(api, "roleUpdate").mockResolvedValue({ seq: 1 });
    try {
      editor(CARGOS.veterano);
      fireEvent.click(screen.getByRole("button", { name: "Cor personalizada" }));
      fireEvent.change(screen.getByLabelText("Hex"), { target: { value: "#1b2a3c" } });
      // Escura como texto: o editor avisa, e as conversas clareiam o nome.
      expect(screen.getByText(/Pouco contraste com o fundo escuro/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
      await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const arg = update.mock.calls[0]![0];
      expect(typeof arg.colorRgb).toBe("number");
      expect(arg.color).toBe(numeroMaisProximo(`#${arg.colorRgb!.toString(16).padStart(6, "0")}`, "cargo"));
      expect(arg.name).toBeUndefined();
    } finally {
      update.mockRestore();
    }
  });

  it("voltar para uma cor do catálogo manda só a curada, que limpa a livre", async () => {
    semear(ADMIN);
    const update = vi.spyOn(api, "roleUpdate").mockResolvedValue({ seq: 1 });
    try {
      editor({ ...CARGOS.veterano, colorRgb: "#336699" });
      fireEvent.click(screen.getByRole("button", { name: "Verde" }));
      fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
      await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const arg = update.mock.calls[0]![0];
      expect(arg.color).toBe(numeroDaCor("role-green"));
      expect("colorRgb" in arg).toBe(false);
    } finally {
      update.mockRestore();
    }
  });

  it("aba Membros: \"Remover\" não aparece contra o Fundador nem quem está no meu nível ou acima", () => {
    semear(ADMIN);
    const todos = useCommunityStore.getState().remote.membersByCommunity[C]!;
    editor(CARGOS.veterano, "members", todos);
    const linha = (nome: string) => screen.getByText(nome).closest("div[class]")!.parentElement!;
    expect(within(linha("Vera")).queryByRole("button", { name: /Remover/ })).toBeTruthy();
    expect(within(linha("Hugo")).queryByRole("button", { name: /Remover/ })).toBeNull();
    expect(within(linha("Flora")).queryByRole("button", { name: /Remover/ })).toBeNull();
    expect(within(linha("Ana")).queryByRole("button", { name: /Remover/ })).toBeNull();
  });

  it("aba Membros do cargo base: ninguém tem \"Remover\" (R-3)", () => {
    semear(ADMIN);
    editor(CARGOS.membro, "members", [membro(VETERANA, "Vera", ["Veterano", "Membro"])]);
    expect(screen.queryByRole("button", { name: /Remover/ })).toBeNull();
  });
});

/* ─── RoleList ────────────────────────────────────────────────────────────── */

describe("RoleList — reordenar só o que o autor alcança (§131.2)", () => {
  function lista(mover = vi.fn()) {
    render(
      <RoleList
        roles={Object.values(CARGOS)}
        selectedId="Veterano"
        onSelect={() => {}}
        mover={mover}
        motivoParado={null}
        movendoId={null}
        minhaPosicao={4}
        novo={null}
        naoSalvos={new Set()}
      />,
    );
    return mover;
  }
  const botao = (cargo: string, sentido: "cima" | "baixo") =>
    screen.getByRole("button", { name: `Mover ${cargo} para ${sentido}` }) as HTMLButtonElement;

  it("Fundador, cargo acima, cargo do meu nível e cargo base não se movem", () => {
    lista();
    for (const c of ["Fundador", "Chefia", "Administração", "Membro"]) {
      expect(botao(c, "cima").disabled, c).toBe(true);
      expect(botao(c, "baixo").disabled, c).toBe(true);
    }
  });

  it("subordinado não sobe acima do meu topo nem desce abaixo do cargo base", () => {
    lista();
    const parado = (cargo: string, sentido: "cima" | "baixo") => botao(cargo, sentido).getAttribute("aria-disabled") === "true";
    expect([parado("Moderação", "cima"), parado("Moderação", "baixo")]).toEqual([true, false]);
    expect([parado("Veterano", "cima"), parado("Veterano", "baixo")]).toEqual([false, true]);
  });

  it("no limite a seta guarda o foco: quem desce o cargo pelo teclado não volta ao começo da tela", () => {
    const mover = lista();
    botao("Veterano", "baixo").focus();
    fireEvent.click(botao("Veterano", "baixo"));
    expect(mover).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(botao("Veterano", "baixo"));
  });

  it("o nome que não coube na linha aparece inteiro na dica; o que coube não ganha nenhuma", () => {
    lista();
    const linha = screen.getByRole("button", { name: "Veterano" });
    const passar = () => {
      vi.useFakeTimers();
      fireEvent.pointerEnter(linha.parentElement!);
      act(() => void vi.advanceTimersByTime(600));
      vi.useRealTimers();
      return screen.queryByRole("tooltip")?.textContent;
    };
    expect(passar()).toBeUndefined();
    Object.defineProperty(within(linha).getByText("Veterano"), "scrollWidth", { value: 200 });
    expect(passar()).toBe("Veterano");
  });

  it("o botão manda UMA op com o índice de destino", () => {
    const mover = lista();
    fireEvent.click(botao("Veterano", "cima"));
    expect(mover).toHaveBeenCalledTimes(1);
    expect(mover).toHaveBeenCalledWith("Veterano", 3);
  });
});

/* ─── ProfileModerationActions ────────────────────────────────────────────── */

describe("ações de moderação no perfil (§131.1, §131.2)", () => {
  function perfil(alvo: string) {
    return render(
      <ProfileModerationActions
        communityId={C}
        identityId={alvo}
        targetLabel="Alvo"
        escrever={() => {}}
        onClose={() => {}}
      />,
    );
  }

  it("a permissão de um cargo secundário conta: Expulsar e Banir aparecem pela união", () => {
    semear(ADMIN);
    perfil(VETERANA);
    expect(screen.getByRole("button", { name: "Expulsar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Banir" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Aplicar timeout" })).toBeNull();
  });

  it("\"Atribuir cargo\" só lista cargo abaixo do meu topo, sem Fundador nem cargo base", () => {
    semear(ADMIN);
    perfil(VETERANA);
    fireEvent.click(screen.getByRole("button", { name: "Atribuir cargo" }));
    const lista = screen.getByRole("list");
    const nomes = within(lista).getAllByRole("button").map((b) => b.textContent);
    expect(nomes).toEqual(["Moderação", "Veterano"]);
    expect(within(lista).getByRole("button", { name: "Veterano" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("o Fundador e quem está no meu nível não são alvo: nada é oferecido", () => {
    semear(ADMIN);
    const { container, rerender } = perfil(FUNDADORA);
    expect(container.textContent).toBe("");
    rerender(
      <ProfileModerationActions communityId={C} identityId={COLEGA} targetLabel="Hugo" escrever={() => {}} onClose={() => {}} />,
    );
    expect(container.textContent).toBe("");
  });

  it("o modal de banimento diz que o que já chegou ao computador do alvo fica lá (L-7)", () => {
    semear(ADMIN);
    perfil(VETERANA);
    fireEvent.click(screen.getByRole("button", { name: "Banir" }));
    expect(document.body.textContent).toMatch(/O que já chegou ao computador de Alvo continua lá/);
  });
});

/* ─── ModerationTab e a porta das abas ────────────────────────────────────── */

describe("aba de moderação — os botões são das permissões de escrita (§131.3)", () => {
  function comRegistros(extra: Partial<ReturnType<typeof useModerationStore.getState>> = {}) {
    useModerationStore.setState({
      bans: [{ communityId: C, identityId: "ee".repeat(32), label: "Eva", byId: EU, at: "2026-12-06T00:00:00.000Z" }],
      timeouts: [
        { communityId: C, identityId: VETERANA, label: "Vera", byId: EU, at: "2026-12-06T00:00:00.000Z", until: Date.now() + 3_600_000 },
      ],
      ...extra,
    });
  }

  it("só com `view_audit_log`: lê banidos e timeouts, sem revogar nem remover", () => {
    useCommunityStore.setState({});
    semear(["Membro"]);
    useCommunityStore.setState((s) => ({
      remote: { ...s.remote, roles: { ...s.remote.roles, Membro: { ...CARGOS.membro, permissions: ["view_audit_log"] as Permission[] } } },
    }));
    comRegistros();
    render(<ModerationTab community={comunidade} />);
    fireEvent.click(screen.getByRole("tab", { name: /Banidos/ }));
    expect(screen.getByText("Eva")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Revogar banimento/ })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Timeouts/ }));
    expect(screen.getByText("Vera")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remover timeout/ })).toBeNull();
  });

  it("com `ban_members` e sem `timeout_members`: revoga, mas não remove timeout", () => {
    semear(ADMIN);
    comRegistros({ negadas: { auditLog: true, bans: false, timeouts: true } });
    render(<ModerationTab community={comunidade} />);
    // A sub-aba recusada não aparece e a primeira disponível assume.
    expect(screen.queryByRole("tab", { name: "Log de auditoria" })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Timeouts/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Revogar banimento de Eva" })).toBeTruthy();
  });

  it("L-5 (a): o log e a lista de banidos levam o handle junto do nome", () => {
    semear(ADMIN);
    comRegistros({
      bans: [{ communityId: C, identityId: "ee".repeat(32), label: "Eva", handle: "@xxxx-eeee", byId: EU, at: "2026-12-06T00:00:00.000Z" }],
      auditLog: [
        {
          id: "a1",
          communityId: C,
          type: "ban",
          targetId: "ee".repeat(32),
          targetLabel: "Eva",
          targetHandle: "@xxxx-eeee",
          authorId: EU,
          authorLabel: "Ana",
          authorHandle: "@aaaa-0000",
          timestamp: "2026-12-06T00:00:00.000Z",
        },
      ],
    });
    render(<ModerationTab community={comunidade} />);
    expect(document.body.textContent).toContain("Ana (@aaaa-0000) baniu Eva (@xxxx-eeee)");
    fireEvent.click(screen.getByRole("tab", { name: /Banidos/ }));
    expect(screen.getByText("@xxxx-eeee")).toBeTruthy();
  });

  it("\"Carregar mais\" busca o lote seguinte na fonte e some sem cursor (§14)", () => {
    semear(ADMIN);
    useModerationStore.setState({
      auditCursor: "cursor-1",
      auditLog: [{ id: "a1", communityId: C, type: "ban", targetId: "x", targetLabel: "Eva", authorId: EU, authorLabel: "Ana", timestamp: "2026-12-06T00:00:00.000Z" }],
    });
    const { rerender } = render(<ModerationTab community={comunidade} />);
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
    expect(carregarMaisAuditoria).toHaveBeenCalledWith(C);
    useModerationStore.setState({ auditCursor: null });
    rerender(<ModerationTab community={comunidade} />);
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });
});

describe("Configurações da comunidade — a porta das abas (§131.3)", () => {
  it("quem só tem `ban_members` alcança a aba de moderação; quem não tem nada, não", () => {
    semear(["Moderação", "Membro"]);
    const { unmount } = render(<CommunitySettings community={comunidade} onClose={() => {}} />);
    expect(screen.getByRole("tab", { name: /Moderação/ })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Cargos/ })).toBeNull();
    unmount();

    semear(["Veterano", "Membro"]);
    useCommunityStore.setState((s) => ({
      remote: { ...s.remote, roles: { ...s.remote.roles, Veterano: { ...CARGOS.veterano, permissions: [] } } },
    }));
    render(<CommunitySettings community={comunidade} onClose={() => {}} />);
    expect(screen.queryByRole("tab", { name: /Moderação/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /Geral/ })).toBeTruthy();
  });
});
