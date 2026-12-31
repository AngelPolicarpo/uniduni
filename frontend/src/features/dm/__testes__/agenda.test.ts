// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { useDmStore } from "../../../store/dmStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { abrirLista, atividade, excluirCategoria, idSala, mover, organizar, preferencia, termo, type Agenda } from "../agenda";

const categorias = [{ id: "z", nome: "Zona Sul" }, { id: "a", nome: "Álbum", recolhida: true }];
const linhas = [
  { id: "b", nome: "Bia", atividade: 1, sala: false },
  { id: "c", nome: "Caio", atividade: 7, sala: false },
  { id: idSala("1"), nome: "Trabalho", atividade: 2, sala: true },
  { id: "a", nome: "Ângela", atividade: 3, sala: false },
  { id: "d", nome: "Dora", atividade: 4, sala: false },
];
const agenda = () => useSettingsStore.getState().dmAgenda;
beforeEach(() => {
  useSettingsStore.setState({ dmAgenda: { categorias, itens: {} } });
  useDmStore.setState(useDmStore.getInitialState(), true);
});

it("ordena por interação e mantém os fixados em ordem alfabética dentro e fora das categorias", () => {
  expect(organizar(agenda(), linhas)[0]?.linhas.map(l => l.nome)).toEqual(["Caio", "Dora", "Ângela", "Trabalho", "Bia"]);
  for (const id of ["b", "a", idSala("1")]) preferencia(id, { fixado: true });
  const ordem = ["Trabalho", "Ângela", "Bia", "Caio", "Dora"];
  expect(organizar(agenda(), linhas)[0]?.linhas.map(l => l.nome)).toEqual(ordem);
  for (const l of linhas) expect(mover(l.id, "a")).toBe(true);
  const grupos = organizar(agenda(), linhas);
  expect(grupos.map(c => c.nome)).toEqual(["Sem categoria", "Álbum", "Zona Sul"]);
  expect(grupos[1]?.linhas.map(l => l.nome)).toEqual(ordem);
  expect(grupos[1]?.recolhida).toBe(false);
  expect(termo(" ÂNGELA ")).toBe("angela");
});

it("compara a última chamada atendida com a mensagem mais recente", () => {
  expect(atividade(7, { chamada: 11 })).toBe(11);
  expect(atividade(14, { chamada: 11 })).toBe(14);
  expect(atividade(7)).toBe(7);
});

it("rejeita a segunda sala sem retirar nenhuma da posição anterior e libera a vaga ao mover", () => {
  const primeira = idSala("1"), segunda = idSala("2");
  expect(mover(primeira, "a")).toBe(true);
  expect(mover(segunda, "z")).toBe(true);
  const antes = agenda();
  expect(mover(segunda, "a")).toBe(false);
  expect(agenda()).toBe(antes);
  expect(mover(primeira, "")).toBe(true);
  expect(mover(segunda, "a")).toBe(true);
  expect(mover(primeira, "inexistente")).toBe(false);
});

it("apagar categoria e retirar favorito preservam etiqueta, contato e fixação", () => {
  const etiqueta = { cor: "#2468ab", opacidade: 34 };
  preferencia("b", { favorito: true, fixado: true, etiqueta });
  mover("b", "z");
  const nova: Agenda = excluirCategoria(agenda(), "z");
  expect(nova.itens.b).toEqual({ favorito: true, fixado: true, etiqueta, categoria: "" });
  useDmStore.setState({ ativa: "b", ultima: "b", filtro: "favoritas" });
  preferencia("b", { favorito: false });
  expect(useDmStore.getState().ativa).toBeNull();
  expect(agenda().itens.b).toEqual({ favorito: false, fixado: true, etiqueta, categoria: "z" });
  abrirLista("todas");
  expect(organizar(agenda(), linhas).find(c => c.id === "z")?.linhas[0]?.nome).toBe("Bia");
});
