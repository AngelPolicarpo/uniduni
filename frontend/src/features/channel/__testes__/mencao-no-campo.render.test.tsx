// @vitest-environment jsdom
/**
 * A lista de menções no campo de verdade (§9, 2.1.1).
 *
 * O que se afirma: o que a pessoa não escolheu não é escolhido por ela. `@` seguido de `Enter`
 * confirmava `@everyone`, que é o primeiro da lista, e avisava a comunidade inteira.
 */

import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  avisarQueEstouDigitando: vi.fn(),
}));

import type { Channel, Community, Member, Role } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { SlidePanel } from "../../../components/ui/SlidePanel";
import { Composer } from "../Composer";
import { MessageEditor } from "../MessageEditor";

const C = "c1";
const EU = "aa".repeat(32);
const canal = { id: "ch1", communityId: C, categoryId: "cat1", type: "text", name: "geral" } as Channel;
const comunidade = {
  id: C, name: "Clã", categoryIds: ["cat1"], roleIds: ["r1", "r2"],
} as unknown as Community;
const cargos = {
  r1: { id: "r1", communityId: C, name: "Membro", position: 1, isDefault: true, mentionable: false, memberCount: 3, permissions: ["send_messages", "mention_everyone"] },
  r2: { id: "r2", communityId: C, name: "Moderação", position: 2, mentionable: true, memberCount: 1, permissions: [] },
} as unknown as Record<string, Role>;

const membro = (letra: string, nome: string, presence = "online") =>
  ({
    identityId: letra.repeat(64), communityId: C, displayName: nome, handle: `@${letra.repeat(4)}`,
    avatarColor: "accent", roleIds: ["r1"], presence,
  }) as unknown as Member;
const eu = { ...membro("a", "Ana"), identityId: EU };

function comMembros(...membros: Member[]) {
  useCommunityStore.setState((s) => ({
    remote: { ...s.remote, membersByCommunity: { [C]: [eu, ...membros] } },
  }));
}

const inicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
};
const send = vi.fn(async (_: { mentions: string[] }) => undefined);

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {};
  send.mockClear();
  useIdentityStore.setState({ identity: { id: EU, displayName: "Ana" } as never });
  useMessageStore.setState({ send: send as never });
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, communities: { [C]: comunidade }, order: [C], channels: { ch1: canal }, roles: cargos, euId: EU },
  } as never);
  comMembros(membro("b", "Bia"), membro("c", "Caio"));
});

afterEach(() => {
  cleanup();
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useIdentityStore.setState(inicial.identidade, true);
});

const campo = () => screen.getByRole("textbox", { name: "Conversar em #geral" }) as HTMLTextAreaElement;
const digitar = (texto: string) => fireEvent.change(campo(), { target: { value: texto } });
const tecla = (key: string) => fireEvent.keyDown(campo(), { key });
const linhas = () => screen.getAllByRole("option").map((o) => o.textContent ?? "");
const selecionada = () => screen.getByRole("option", { selected: true }).textContent ?? "";

it("`@` e Enter falam com uma pessoa: `@everyone` está no topo, mas não nasce escolhido", () => {
  render(<Composer channel={canal} />);
  digitar("@");
  expect(linhas()[0]).toContain("everyone");
  expect(selecionada()).toContain("Bia");
  tecla("Enter");
  expect(campo().value).toBe("@Bia ");
});

it("sem pessoa no filtro, o cargo; `@everyone` só quando é o que sobrou", () => {
  render(<Composer channel={canal} />);
  digitar("@mod");
  expect(selecionada()).toContain("Moderação");
  digitar("@every");
  tecla("Enter");
  expect(campo().value).toBe("@everyone ");
});

it("o mouse parado onde a lista abre não escolhe; o que se move, sim", () => {
  render(<Composer channel={canal} />);
  digitar("@");
  const topo = screen.getAllByRole("option")[0]!;
  fireEvent.mouseEnter(topo);
  fireEvent.mouseMove(topo);
  expect(selecionada()).toContain("Bia");
  const andou = createEvent.mouseMove(topo);
  Object.defineProperty(andou, "movementY", { value: 3 });
  fireEvent(topo, andou);
  expect(selecionada()).toContain("everyone");
});

it("alguém entra ou muda de presença com a lista aberta: aparece, e a escolha continua na mesma pessoa", () => {
  render(<Composer channel={canal} />);
  digitar("@");
  tecla("ArrowDown");
  expect(selecionada()).toContain("Caio");
  act(() => comMembros(membro("b", "Bia", "offline"), membro("c", "Caio"), membro("d", "Beto")));
  expect(linhas().some((l) => l.includes("Beto"))).toBe(true);
  expect(selecionada()).toContain("Caio");
  tecla("Enter");
  expect(campo().value).toBe("@Caio ");
});

it("a lista fecha quando o campo perde o foco e volta com ele; clicar nela não o tira do campo", () => {
  render(<Composer channel={canal} />);
  digitar("@b");
  expect(fireEvent.mouseDown(screen.getByText("Membros"))).toBe(false);
  expect(screen.queryByRole("listbox")).not.toBeNull();
  fireEvent.blur(campo());
  expect(screen.queryByRole("listbox")).toBeNull();
  tecla("Enter");
  expect(campo().value).toBe("");
  digitar("@b");
  fireEvent.blur(campo());
  fireEvent.click(campo());
  expect(selecionada()).toContain("Bia");
  fireEvent.mouseDown(screen.getByRole("option", { selected: true }));
  expect(campo().value).toBe("@Bia ");
});

it("o campo diz ao leitor de tela que lista abriu e quem o Enter escolhe", () => {
  render(<Composer channel={canal} />);
  const aponta = () => ["aria-controls", "aria-activedescendant"].map((a) => campo().getAttribute(a));
  const aberta = () => [screen.getByRole("listbox").id, screen.getByRole("option", { selected: true }).id];
  expect(aponta()).toEqual([null, null]);
  digitar("@");
  const primeira = aberta();
  expect(new Set(primeira).size).toBe(2);
  expect(aponta()).toEqual(primeira);
  tecla("ArrowDown");
  expect(aberta()[1]).not.toBe(primeira[1]);
  expect(aponta()).toEqual(aberta());
  digitar("@xyz");
  expect(aponta()).toEqual([null, null]);
  tecla("Escape");
  expect(aponta()).toEqual([null, null]);
});

/** O que o campo pinta é quem será avisado, nem mais nem menos. */
const pintadas = () => [...document.querySelectorAll(".composer-mirror span")].map((s) => s.textContent);
function avisados() {
  tecla("Enter");
  return send.mock.lastCall?.[0].mentions;
}
const [BIA, CAIO] = ["b".repeat(64), "c".repeat(64)];

it.each(["(", "[", '"', "“", "**", "vamos (eu e "])("depois de %s a menção abre, aparece marcada e avisa", (antes) => {
  render(<Composer channel={canal} />);
  digitar(`${antes}@b`);
  tecla("Enter");
  expect(campo().value).toBe(`${antes}@Bia `);
  expect(pintadas()).toEqual(["@Bia"]);
  expect(avisados()).toEqual([BIA]);
});

it("o nome que começa como outro é de uma pessoa só: tirada a Bia, sobra a Bia Torres", () => {
  comMembros(membro("b", "Bia"), membro("c", "Bia Torres"));
  render(<Composer channel={canal} />);
  digitar("@bia");
  tecla("Enter");
  digitar("@Bia @bia");
  tecla("ArrowDown");
  tecla("Enter");
  expect(campo().value).toBe("@Bia @Bia Torres ");
  expect(pintadas()).toEqual(["@Bia", "@Bia Torres"]);
  digitar("@Bia Torres ");
  expect(pintadas()).toEqual(["@Bia Torres"]);
  expect(avisados()).toEqual([CAIO]);
});

it("na thread, `Esc` fecha a lista e o painel fica; o seguinte fecha o painel", () => {
  const onClose = vi.fn();
  render(
    <SlidePanel title="Thread" onClose={onClose}>
      <Composer channel={canal} threadId="t1" />
    </SlidePanel>,
  );
  digitar("@b");
  tecla("Escape");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(campo().value).toBe("@b");
  expect(onClose).not.toHaveBeenCalled();
  tecla("Escape");
  expect(onClose).toHaveBeenCalledOnce();
});

it("na thread, `Esc` no editor cancela a edição e o painel fica", () => {
  const onClose = vi.fn();
  const onCancel = vi.fn();
  render(
    <SlidePanel title="Thread" onClose={onClose}>
      <MessageEditor message={{ content: "oi" }} onCancel={onCancel} onSave={() => {}} />
    </SlidePanel>,
  );
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Editar mensagem" }), { key: "Escape" });
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});
