// @vitest-environment jsdom
/**
 * A lista de membros (§8, 1.3) pelo teclado e pelo filtro: abrir e digitar procura, as setas
 * andam pelas pessoas, e quem tem o nome repetido se acha pelo identificador.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";
import type { Community, Member, Role } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { MembersPanel } from "../MembersPanel";

const comunidade = {
  id: "c", name: "Oficina", iconColor: "accent", hostPeerId: "host", isHostedByMe: false, memberCount: 4,
  categoryIds: [], roleIds: ["mod", "base"], connectionHealth: { hostStatus: "online" },
} as Community;
const base = {
  id: "base", communityId: "c", name: "Membro", color: "role-neutral", position: 0, permissions: [],
  isDefault: true, isFounder: false,
} as unknown as Role;

function pessoa(identityId: string, displayName: string, handle: string, outros: Partial<Member> = {}): Member {
  return {
    identityId, communityId: "c", displayName, handle, avatarColor: "accent", roleIds: ["base"],
    joinedAt: "2026-01-01T00:00:00.000Z", presence: "online", banned: false, ...outros,
  };
}

function abrir(filtroInicial?: string) {
  render(<MembersPanel community={comunidade} onClose={() => {}} {...(filtroInicial === undefined ? {} : { filtroInicial })} />);
}
/** Quem tem o foco, pelo texto que a pessoa lê. */
const comFoco = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
const tecla = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });

beforeEach(() => {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      roles: { base },
      communities: { c: comunidade },
      membersByCommunity: {
        c: [
          pessoa("1", "Ana", "@aaaa-1111"),
          pessoa("2", "Bia", "@bbbb-2222"),
          pessoa("3", "Sofia Prado", "@k3f9-2mqa", { nickname: "sofi" }),
          pessoa("4", "Zeca", "@zzzz-4444", { presence: "offline" }),
        ],
      },
    } as never,
  });
});
afterEach(() => {
  cleanup();
  useCommunityStore.setState(useCommunityStore.getInitialState(), true);
});

it("abre no campo, e as setas vão das pessoas ao grupo offline e voltam", () => {
  abrir();
  expect(comFoco()).toBe("Buscar membro");
  tecla("ArrowDown");
  expect(comFoco()).toBe("Ana");
  tecla("ArrowDown");
  expect(comFoco()).toBe("Bia");
  tecla("End");
  expect(comFoco()).toBe("Offline — 1");
  tecla("Home");
  tecla("ArrowUp");
  expect(comFoco()).toBe("Buscar membro");
});

it("é uma parada de Tab só, na última pessoa focada ou na primeira", async () => {
  const user = userEvent.setup();
  render(<><MembersPanel community={comunidade} onClose={() => {}} /><button type="button">depois</button></>);
  await user.tab();
  expect(comFoco()).toBe("Ana");
  await user.tab();
  expect(comFoco()).toBe("depois");
  await user.tab({ shift: true });
  await user.keyboard("{ArrowDown}");
  expect(comFoco()).toBe("Bia");
  await user.tab({ shift: true });
  expect(comFoco()).toBe("Buscar membro");
  await user.tab();
  expect(comFoco()).toBe("Bia");
});

it("com o menu de uma pessoa aberto, as setas são do menu", () => {
  abrir();
  fireEvent.contextMenu(screen.getByRole("button", { name: /Ana/ }));
  const [primeiro, segundo] = screen.getAllByRole("menuitem");
  primeiro!.focus();
  tecla("ArrowDown");
  expect(document.activeElement).toBe(segundo ?? primeiro);
});

it.each(["@k3f9", "prado", "sofi"])("acha por %s: identificador, nome e apelido", (texto) => {
  abrir();
  fireEvent.change(screen.getByRole("textbox", { name: "Buscar membro" }), { target: { value: texto } });
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByRole("button", { name: /sofi/ })).toBeTruthy();
});

it("quem veio da busca cai na linha da pessoa escolhida, mesmo offline", () => {
  abrir("Zeca");
  expect(comFoco()).toBe("Zeca");
});

it("quem tem o foco muda de grupo, e o foco vai junto; some da lista, e fica com o vizinho", () => {
  abrir();
  const muda = (identityId: string, outros: Partial<Member>) =>
    act(() =>
      useCommunityStore.setState((s) => ({
        remote: {
          ...s.remote,
          membersByCommunity: { c: s.remote.membersByCommunity.c!.map((m) => (m.identityId === identityId ? { ...m, ...outros } : m)) },
        },
      })),
    );
  act(() =>
    useCommunityStore.setState((s) => ({
      remote: { ...s.remote, roles: { ...s.remote.roles, mod: { ...base, id: "mod", name: "Moderador", position: 1, isDefault: false } } },
    })),
  );
  tecla("ArrowDown");
  tecla("ArrowDown");
  expect(comFoco()).toBe("Bia");
  muda("2", { roleIds: ["base", "mod"] });
  expect(screen.getAllByRole("listitem")[0]!.textContent).toContain("Bia");
  expect(comFoco()).toBe("Bia");
  // Offline com o grupo fechado: a linha some.
  muda("2", { presence: "offline" });
  expect(comFoco()).toBe("Ana");
});
