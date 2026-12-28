// @vitest-environment jsdom
/**
 * U-37 (emenda de 2026-12-10) — a mesma pessoa em toda tela: o rótulo da comunidade
 * (apelido, senão nome), o aviso de nome repetido de L-5 (b), o `handle` de L-5 (a), o painel
 * de membros com "Offline" e a forma do ponto de presença.
 */
import { cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import { Avatar } from "../../../components/ui/Avatar";
import type { Community, Member, Role, VoiceParticipant } from "../../../domain/types";
import type { AuditItem, BanItem, UserRef } from "../../../ipc/dto";
import { banido, entradaDeAuditoria, membroDeRef } from "../../../live/adaptadores";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { useMentionCandidates } from "../../channel/mentions";
import { VoiceTile } from "../../voice/VoiceTile";
import { MembersPanel } from "../MembersPanel";
import { NomeDeMembro, TEXTO_NOME_REPETIDO } from "../NomeDeMembro";
import { ProfilePopover } from "../ProfilePopover";

const C = "c1";
const EU = "aa".repeat(32);
const ANA1 = "bb".repeat(32);
const ANA2 = "cc".repeat(32);
const ZE = "dd".repeat(32);
const OFF = "ee".repeat(32);

const CARGO: Role = {
  id: "r-membro",
  communityId: C,
  name: "Membro",
  color: "role-neutral",
  position: 0,
  isDefault: true,
  mentionable: false,
  permissions: [],
  memberCount: 5,
} as unknown as Role;

const comunidade = {
  id: C, name: "Clã", roleIds: [CARGO.id], connection: { status: "connected", peers: 2 },
} as unknown as Community;

function membro(identityId: string, displayName: string, extra: Partial<Member> = {}): Member {
  return {
    identityId,
    communityId: C,
    displayName,
    handle: `@${identityId.slice(0, 4)}-${identityId.slice(4, 8)}`,
    avatarColor: "accent",
    roleIds: [CARGO.id],
    joinedAt: "2026-12-01T00:00:00.000Z",
    presence: "online",
    banned: false,
    ...extra,
  } as Member;
}

const estadoInicial = {
  comunidade: useCommunityStore.getState(),
  identidade: useIdentityStore.getState(),
  voz: useVoiceStore.getState(),
};

function roster(membros: Member[] | undefined) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      roles: { [CARGO.id]: CARGO },
      ...(membros !== undefined ? { membersByCommunity: { [C]: membros } } : {}),
      euId: EU,
    },
  });
}

beforeEach(() => {
  useCommunityStore.setState(estadoInicial.comunidade, true);
  useIdentityStore.setState(estadoInicial.identidade, true);
  useVoiceStore.setState(estadoInicial.voz, true);
  useIdentityStore.setState({
    identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Eu", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
  roster([
    membro(EU, "Eu"),
    membro(ANA1, "Ana", { collision: true }),
    membro(ANA2, "Ana", { collision: true }),
    membro(ZE, "Zuleica", { nickname: "Abelha" }),
    membro(OFF, "Otávio", { presence: "offline" }),
  ]);
});
afterEach(cleanup);

describe("L-5 (b) — o aviso de nome repetido chega à tela", () => {
  it("o adaptador não descarta mais a marca que o núcleo manda", () => {
    const ref: UserRef = { key: ANA1, displayName: "Ana", handle: "@qexv-qexv", avatarColor: "accent", collision: true };
    expect(membroDeRef(C, ref).collision).toBe(true);
    expect(membroDeRef(C, { ...ref, collision: false }).collision).toBeUndefined();
  });

  it("nome repetido leva o handle à vista, com a frase no título", () => {
    render(<NomeDeMembro communityId={C} identityId={ANA1} />);
    const marca = screen.getByTitle(TEXTO_NOME_REPETIDO);
    expect(marca.textContent).toContain("@bbbb-bbbb");
    expect(marca.textContent).toContain("Nome repetido");
  });

  it("sem colisão, o handle só aparece quando pedido; o rótulo é o apelido", () => {
    const { container, rerender } = render(<NomeDeMembro communityId={C} identityId={ZE} />);
    expect(container.textContent).toBe("Abelha");
    rerender(<NomeDeMembro communityId={C} identityId={ZE} mostrarHandle />);
    expect(container.textContent).toBe("Abelha@dddd-dddd");
    expect(screen.queryByTitle(TEXTO_NOME_REPETIDO)).toBeNull();
  });

  it("o perfil diz por extenso quem é quem", () => {
    render(<ProfilePopover communityId={C} identityId={ANA2} anchor={new DOMRect(0, 0, 10, 10)} onClose={() => {}} />);
    expect(screen.getByRole("dialog").textContent).toContain(`${TEXTO_NOME_REPETIDO} Este é @cccc-cccc.`);
  });
});

describe("L-5 (a) — o handle junto do nome na moderação", () => {
  it("o log traz o handle de quem agiu e deriva o do alvo pessoa (§6.1)", () => {
    const item: AuditItem = {
      id: "a1",
      seq: 1,
      type: "ban",
      targetKey: "127fcdec659eed38065a41b80402641430c567ec834b7d8a8ab4c4d4998c90b5",
      targetLabel: "Ana",
      by: { key: EU, displayName: "Eu", handle: "@aaaa-aaaa", avatarColor: "accent", collision: false },
      byLabel: "Eu",
      at: 0,
    };
    const e = entradaDeAuditoria(item, C);
    expect(e.authorHandle).toBe("@aaaa-aaaa");
    expect(e.targetHandle).toBe("@29zw-vv35");
    // Alvo que não é pessoa (um canal) não ganha handle inventado.
    const canal = entradaDeAuditoria({ ...item, type: "createChannel", targetKey: undefined, targetId: "ch1" } as AuditItem, C);
    expect(canal.targetHandle).toBeUndefined();
  });

  it("o banido leva o handle do fio", () => {
    const item: BanItem = {
      target: { key: ANA1, displayName: "Ana", handle: "@qexv-qexv", avatarColor: "accent", collision: false },
      by: { key: EU, displayName: "Eu", handle: "@aaaa-aaaa", avatarColor: "accent", collision: false },
      at: 0,
    };
    expect(banido(item, C).handle).toBe("@qexv-qexv");
  });
});

describe("§8 1.3 — painel de membros", () => {
  function painel() {
    render(<MembersPanel community={comunidade} onClose={() => {}} />);
  }
  const nomesNaOrdem = (raiz: HTMLElement) =>
    within(raiz)
      .getAllByRole("listitem")
      .map((li) => li.querySelector("button")?.textContent ?? "");

  it("offline vai para \"Offline — N\", recolhido; um clique abre", () => {
    painel();
    const botao = screen.getByRole("button", { name: /Offline — 1/ });
    expect(botao.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Otávio")).toBeNull();
    fireEvent.click(botao);
    expect(screen.getByText("Otávio")).toBeTruthy();
  });

  it("a ordem é a do nome mostrado (apelido), com o handle desempatando", () => {
    painel();
    const grupo = screen.getByRole("heading", { name: /Membro — 4/ }).closest("section")!;
    const nomes = nomesNaOrdem(grupo);
    expect(nomes[0]).toContain("Abelha");
    expect(nomes[1]).toContain("@bbbb-bbbb");
    expect(nomes[2]).toContain("@cccc-cccc");
    expect(nomes[3]).toContain("Eu");
  });

  it("buscando, o offline aparece sem precisar abrir", () => {
    painel();
    fireEvent.change(screen.getByRole("textbox", { name: "Buscar membro" }), { target: { value: "otav" } });
    expect(screen.getByText("Otávio")).toBeTruthy();
  });

  it("roster que ainda não chegou é skeleton, não lista vazia", () => {
    roster(undefined);
    painel();
    expect(screen.getByRole("list", { name: "Carregando membros" })).toBeTruthy();
  });
});

describe("§9 2.1.1 — autocomplete de menção", () => {
  it("a segunda linha leva o handle, e duas \"Ana\" deixam de ser iguais", () => {
    const { result } = renderHook(() => useMentionCandidates(C));
    const anas = result.current.filter((c) => c.kind === "member" && c.label === "Ana");
    expect(anas.map((c) => c.secondary)).toEqual(["Membro · @bbbb-bbbb", "Membro · @cccc-cccc"]);
    const membros = result.current.filter((c) => c.kind === "member").map((c) => c.label);
    expect(membros.indexOf("Abelha")).toBeLessThan(membros.indexOf("Ana"));
  });
});

describe("a chamada usa o mesmo nome", () => {
  const participante: VoiceParticipant = {
    identityId: ZE,
    speaking: false,
    muted: false,
    deafened: false,
    cameraOn: false,
    sharingScreen: false,
    connectionToMe: "ok",
  };

  it("o tile diz o apelido, e não se anuncia como botão de alternar", () => {
    render(
      <ul>
        <VoiceTile communityId={C} participant={participante} isLocal={false} onOpenProfile={() => {}} />
      </ul>,
    );
    const tile = screen.getByRole("button", { name: "Abelha" });
    expect(tile.hasAttribute("aria-pressed")).toBe(false);
  });

  it("nome repetido na chamada também leva a marca", () => {
    render(
      <ul>
        <VoiceTile communityId={C} participant={{ ...participante, identityId: ANA1 }} isLocal={false} onOpenProfile={() => {}} />
      </ul>,
    );
    expect(screen.getByTitle(TEXTO_NOME_REPETIDO).textContent).toContain("@bbbb-bbbb");
  });
});

describe("§5.4 (emenda de 2026-12-10) — presença com forma, não só cor", () => {
  it("ausente é lua, ocupado tem barra, online é cheio", () => {
    const { container, rerender } = render(<Avatar name="A" color="accent" presence="idle" size="md" />);
    const forma = () => container.querySelector("[data-presenca] [data-forma]")?.getAttribute("data-forma") ?? null;
    expect(forma()).toBe("lua");
    rerender(<Avatar name="A" color="accent" presence="dnd" size="md" />);
    expect(forma()).toBe("barra");
    rerender(<Avatar name="A" color="accent" presence="online" size="md" />);
    expect(forma()).toBeNull();
    rerender(<Avatar name="A" color="accent" presence="offline" size="md" />);
    expect(forma()).toBeNull();
  });
});
