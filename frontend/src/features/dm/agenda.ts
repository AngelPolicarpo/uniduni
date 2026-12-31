import { useSettingsStore } from "../../store/settingsStore";
import { useDmStore } from "../../store/dmStore";
import { useUiStore } from "../../store/uiStore";

export type Categoria = { id: string; nome: string; recolhida?: boolean };
export type Etiqueta = { cor: string; opacidade: number };
export type Preferencias = { favorito?: boolean; fixado?: boolean; categoria?: string; etiqueta?: Etiqueta; chamada?: number };
export type Agenda = { categorias: Categoria[]; itens: Record<string, Preferencias> };
export const idSala = (id: string) => "sala:" + id;
export const alfabetica = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });
export const termo = (s: string) => s.normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase().trim();
export const vazia: Preferencias = {};
export const formatoArrasto = "application/x-uniduni-conversa";
export const atividade = (instante: number, p?: Preferencias) => Math.max(instante, p?.chamada ?? 0);

export function abrirLista(filtro: "todas" | "favoritas" | "bloqueadas") {
  const dm = useDmStore.getState();
  const atual = dm.conversas.find(c => c.conversationId === (dm.ativa ?? dm.ultima));
  const incluir = filtro === "todas" ? atual?.state !== "blocked" :
    filtro === "bloqueadas" ? atual?.state === "blocked" :
    atual && atual.state !== "blocked" && useSettingsStore.getState().dmAgenda.itens[atual.conversationId]?.favorito;
  useDmStore.setState({ filtro, ...(incluir ? {} : { ativa: null, ultima: null, detalhe: null }), notasAbertas: false });
  useUiStore.getState().abrirDm();
}

export function atualizarAgenda(mudar: (agenda: Agenda) => Agenda) {
  useSettingsStore.setState(s => ({ dmAgenda: mudar(s.dmAgenda) }));
}

export function preferencia(id: string, ajuste: Partial<Preferencias>) {
  atualizarAgenda(a => ({ ...a, itens: { ...a.itens, [id]: { ...a.itens[id], ...ajuste } } }));
  const dm = useDmStore.getState();
  if (ajuste.favorito === false && dm.filtro === "favoritas" && dm.ativa === id)
    useDmStore.setState({ ativa: null, ultima: null, detalhe: null });
}

export function removerDaAgenda(id: string) {
  atualizarAgenda(a => {
    const { [id]: _removido, ...itens } = a.itens;
    return { ...a, itens };
  });
}

export function salaOcupada(a: Agenda, grupo: string, id: string) {
  return id.startsWith("sala:") && !!grupo && Object.entries(a.itens)
    .some(([k, i]) => k !== id && k.startsWith("sala:") && i.categoria === grupo);
}

export function mover(id: string, categoria: string): boolean {
  const a = useSettingsStore.getState().dmAgenda;
  if (categoria && (!a.categorias.some(c => c.id === categoria) || salaOcupada(a, categoria, id))) return false;
  atualizarAgenda(estado => ({
    categorias: estado.categorias.map(c => c.id === categoria ? { ...c, recolhida: false } : c),
    itens: { ...estado.itens, [id]: { ...estado.itens[id], categoria } },
  }));
  return true;
}

export function excluirCategoria(a: Agenda, id: string): Agenda {
  return {
    categorias: a.categorias.filter(c => c.id !== id),
    itens: Object.fromEntries(Object.entries(a.itens).map(([k, v]) => [k, v.categoria === id ? { ...v, categoria: "" } : v])),
  };
}

export type Linha = { id: string; nome: string; atividade: number; sala: boolean };
export function organizar<T extends Linha>(a: Agenda, linhas: T[], simples = false) {
  const grupos = new Map<string, T[]>([["", []]]);
  const categorias = simples ? [] : [...a.categorias].sort((x,y) => alfabetica.compare(x.nome, y.nome));
  for (const c of categorias) grupos.set(c.id, []);
  for (const linha of linhas) (grupos.get(a.itens[linha.id]?.categoria ?? "") ?? grupos.get("")!).push(linha);
  const prioridade = (l: Linha) => !a.itens[l.id]?.fixado ? 2 : l.sala ? 0 : 1;
  for (const itens of grupos.values()) itens.sort((x,y) =>
    prioridade(x) - prioridade(y) || (prioridade(x) === 2 ? y.atividade - x.atividade : 0)
    || alfabetica.compare(x.nome, y.nome) || x.id.localeCompare(y.id));
  return [{ id: "", nome: "Sem categoria" }, ...categorias].map((c: Categoria) => ({ ...c, linhas: grupos.get(c.id)! }));
}
