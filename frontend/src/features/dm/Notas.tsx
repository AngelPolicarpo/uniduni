import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, NotebookPen, Pencil, Pin, PinOff, Search, Send, Trash2, X } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { cn } from "../../lib/cn";
import { useReservaInferior } from "../../lib/reservaInferior";
import { atualizar, consultar, type Nota } from "../../store/arquivoLocal";
import { contaDoDocumento } from "../../store/persistenciaPorConta";
import { useToastStore } from "../../store/toastStore";

const horario = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function Notas({ onBack, className }: { onBack: () => void; className?: string }) {
  const [notas, listar] = useState<Nota[]>([]);
  const [estado, carregar] = useState<"abrindo" | "pronto" | "erro">("abrindo");
  const [texto, escrever] = useState("");
  const [busca, buscar] = useState("");
  const [editando, editar] = useState<Nota | null>(null);
  const [exclusao, confirmar] = useState<Nota | null>(null);
  const [salvando, salvar] = useState(false);
  const rascunho = useRef("");
  const campo = useRef<HTMLTextAreaElement>(null);
  const fim = useRef<HTMLDivElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  useReservaInferior(caixa);
  const conta = contaDoDocumento();

  useEffect(() => {
    let saiu = false;
    void consultar(conta, "notas").then((itens) => {
      if (!saiu) { listar(itens); carregar("pronto"); }
    }).catch(() => { if (!saiu) carregar("erro"); });
    return () => { saiu = true; };
  }, [conta]);
  useEffect(() => { if (estado === "pronto") campo.current?.focus(); }, [estado]);
  useEffect(() => {
    if (!busca) fim.current?.scrollIntoView?.({ block: "nearest" });
  }, [notas.length, busca]);

  function mudarEdicao(nota: Nota | null) {
    if (nota && !editando) rascunho.current = texto;
    editar(nota);
    escrever(nota?.texto ?? rascunho.current);
    campo.current?.focus();
  }

  async function gravar(nota: Nota, acao: "enviar" | "fixar" | "apagar") {
    if (salvando) return;
    salvar(true);
    try {
      const apagar = acao === "apagar";
      await atualizar(conta, "notas", apagar ? [] : [nota], apagar ? [nota.id] : []);
      listar((lista) => [...lista.filter((n) => n.id !== nota.id), ...(apagar ? [] : [nota])]);
      if (apagar) confirmar(null);
      if (acao === "enviar" || (apagar && editando?.id === nota.id)) {
        if (editando) mudarEdicao(null);
        else escrever("");
        buscar("");
        campo.current?.focus();
      }
    } catch {
      useToastStore.getState().showToast("Não foi possível salvar a alteração neste dispositivo.", "error");
    } finally { salvar(false); }
  }
  function enviar() {
    if (estado !== "pronto" || !texto.trim()) return;
    const base = editando ? { ...editando, editada: Date.now() } : { id: crypto.randomUUID(), data: Date.now() };
    void gravar({ ...base, texto: texto.trim() }, "enviar");
  }
  const itens = notas.filter((n) => n.texto.toLocaleLowerCase().includes(busca.trim().toLocaleLowerCase()))
    .sort((a, b) => Number(!!b.fixada) - Number(!!a.fixada) || a.data - b.data);

  return <section className={cn("flex min-h-0 min-w-0 flex-1 flex-col bg-surface-primary", className)} aria-label="Notas">
    <header className="shell-header gap-3 px-4">
      <button className="tablet:hidden" aria-label="Voltar para conversas" onClick={onBack}><ArrowLeft size={18} /></button>
      <NotebookPen className="shrink-0 text-accent-readable" size={20} />
      <div className="min-w-0 flex-1">
        <h2 className="text-heading-3 text-text-primary">Notas</h2>
        <p className="truncate text-caption text-text-secondary">Só nesta conta e neste dispositivo</p>
      </div>
      <label className="flex w-2/5 max-w-60 items-center gap-2 rounded-md border border-border-default bg-surface-app px-2 py-1.5 text-meta text-text-secondary">
        <Search size={16} /><input type="search" className="min-w-0 flex-1" aria-label="Buscar notas" placeholder="Buscar notas" value={busca} onChange={(e) => buscar(e.target.value)} />
      </label>
    </header>
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4" role="log" aria-label="Suas notas">
      {!itens.length && <div className="m-auto flex flex-col items-center gap-2 text-center text-body text-text-secondary">
        <NotebookPen size={34} className="mb-2 text-accent-readable" />
        {estado === "erro" ? "Não foi possível abrir as notas neste dispositivo." : estado === "abrindo" ? "Abrindo…" :
          busca ? "Nenhuma nota encontrada." : "Escreva sua primeira nota. Só você a verá aqui."}
      </div>}
      {itens.map((n) => <article key={n.id} className={cn("w-fit max-w-[90%] shrink-0 rounded-xl border p-3",
        n.fixada ? "border-accent-readable/40 bg-accent-muted-bg" : "border-border-default bg-surface-sidebar")}>
        <p className="text-body whitespace-pre-wrap wrap-anywhere text-text-primary">{n.texto}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1 text-caption text-text-secondary">
          {n.fixada && <Pin size={13} aria-label="Fixada" />}
          <time className="mr-2">{horario.format(n.data)}{n.editada && " · editada"}</time>
          <Button variant="icon" size="sm" aria-label={n.fixada ? "Desafixar nota" : "Fixar nota"} disabled={salvando || !!editando}
            onClick={() => void gravar({ ...n, fixada: !n.fixada }, "fixar")}>{n.fixada ? <PinOff size={15} /> : <Pin size={15} />}</Button>
          <Button variant="icon" size="sm" aria-label="Editar nota" disabled={salvando} onClick={() => mudarEdicao(n)}><Pencil size={15} /></Button>
          <Button variant="icon" size="sm" aria-label="Excluir nota" disabled={salvando} onClick={() => confirmar(n)}><Trash2 size={15} /></Button>
        </div>
      </article>)}
      <div ref={fim} />
    </div>
    <div ref={caixa} className="m-4 mt-0 rounded-lg border border-border-default bg-surface-elevated p-3 focus-within:border-accent-readable">
      {editando && <div className="mb-2 flex items-center justify-between text-meta text-text-secondary">Editando nota
        <button aria-label="Cancelar edição" onClick={() => mudarEdicao(null)}><X size={16} /></button></div>}
      <div className="flex items-end gap-2">
        <textarea ref={campo} aria-label="Escrever nota" placeholder="Escreva uma nota…" value={texto} rows={2} readOnly={estado !== "pronto" || salvando}
          className="max-h-56 min-w-0 flex-1 resize-y text-body text-text-primary outline-none" onChange={(e) => escrever(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && editando) mudarEdicao(null);
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar(); }
          }} />
        <Button aria-label={editando ? "Salvar edição" : "Salvar nota"} onClick={enviar} disabled={salvando || !texto.trim()}>
          {editando ? <Check size={18} /> : <Send size={18} />}
        </Button>
      </div>
    </div>
    {exclusao && <Modal open title="Excluir esta nota?" size="sm" onClose={() => confirmar(null)}>
      <p className="mb-4 line-clamp-3 wrap-anywhere text-text-secondary">{exclusao.texto}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => confirmar(null)}>Cancelar</Button>
        <Button variant="danger" disabled={salvando} onClick={() => void gravar(exclusao, "apagar")}>Excluir</Button>
      </div>
    </Modal>}
  </section>;
}
