import { useState } from "react";
import { Check, Folder, FolderOpen, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { TextField } from "../../components/ui/TextField";
import { cn } from "../../lib/cn";
import type { DmPeerRef } from "../../ipc/dto";
import { useSettingsStore } from "../../store/settingsStore";
import { alfabetica, atualizarAgenda, excluirCategoria, mover, preferencia, salaOcupada, type Categoria } from "./agenda";
import { DmPeerLabel } from "./DmPeerLabel";
import { aparenciaDoPar, corDoPar } from "./dmRegras";

type Destino = { id: string; nome: string; fechar: () => void };
export function EditarCategoria({ categoria, fechar, incluir }: { categoria?: Categoria; fechar: () => void; incluir?: string }) {
  const [nome, renomear] = useState(categoria?.nome ?? "");
  const [excluir, confirmar] = useState(false);
  const categorias = useSettingsStore(s => s.dmAgenda.categorias);
  const existe = categorias.some(c => c.id !== categoria?.id && alfabetica.compare(c.nome, nome.trim()) === 0);
  function salvar() {
    if (existe || !nome.trim()) return;
    const proxima = { ...categoria, id: categoria?.id ?? crypto.randomUUID(), nome: nome.trim() };
    atualizarAgenda(a => ({ ...a, categorias: [...a.categorias.filter(c => c.id !== proxima.id), proxima] }));
    if (incluir) mover(incluir, proxima.id);
    fechar();
  }
  return <Modal open title={excluir ? "Excluir categoria?" : categoria ? "Editar categoria" : "Nova categoria"} size="sm" onClose={fechar}>
    {excluir && categoria ? <>
      <p className="text-body text-text-secondary">As conversas de <strong>{categoria.nome}</strong> voltam à lista sem categoria. As mensagens e os favoritos permanecem.</p>
      <AcoesDoModal className="mt-6">
        <Button variant="ghost" onClick={() => confirmar(false)}>Cancelar</Button>
        <Button variant="danger" onClick={() => { atualizarAgenda(a => excluirCategoria(a, categoria.id)); fechar(); }}>Excluir categoria</Button>
      </AcoesDoModal>
    </> : <form onSubmit={e => { e.preventDefault(); salvar(); }}>
      <TextField label="Nome da categoria" placeholder="Família, trabalho, jogos…" value={nome} onChange={renomear} autoFocus limiteCp={40}
        {...(existe ? { error: "Já existe uma categoria com esse nome." } : { hint: "Arraste contatos e até uma sala para cada categoria." })} />
      <AcoesDoModal className="mt-6">
        {categoria && <Button variant="icon" aria-label="Excluir categoria" type="button" onClick={() => confirmar(true)}><Trash2 size={18} /></Button>}
        <Button variant="ghost" type="button" onClick={fechar}>Cancelar</Button>
        <Button disabled={!nome.trim() || existe} type="submit">{categoria ? "Salvar" : "Criar categoria"}</Button>
      </AcoesDoModal>
    </form>}
  </Modal>;
}

export function MoverPara({ id, nome, fechar }: Destino) {
  const agenda = useSettingsStore(s => s.dmAgenda);
  const atual = agenda.itens[id]?.categoria ?? "";
  const [criar, nova] = useState(false);
  if (criar) return <EditarCategoria fechar={fechar} incluir={id} />;
  return <Modal open title="Mover para categoria" size="sm" onClose={fechar}>
    <p className="mb-3 truncate text-body text-text-secondary">{nome}</p>
    {[{ id: "", nome: "Sem categoria" }, ...[...agenda.categorias].sort((a,b) => alfabetica.compare(a.nome,b.nome))].map(c => {
      const cheia = salaOcupada(agenda, c.id, id);
      return <button type="button" key={c.id} disabled={cheia} aria-pressed={atual === c.id}
        onClick={() => { if (mover(id,c.id)) fechar(); }}
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-body text-text-primary hover:bg-surface-elevated disabled:opacity-60">
        <Folder size={18} /><span className="min-w-0 flex-1 truncate">{c.nome}</span>
        {cheia ? <span className="text-caption">Já tem uma sala</span> : atual === c.id && <Check size={18} className="text-accent-readable" />}
      </button>;
    })}
    <Button className="mt-3" size="sm" variant="ghost" leadingIcon={<FolderOpen size={16} />} onClick={() => nova(true)}>Nova categoria</Button>
  </Modal>;
}

const cores = ["#ef8084", "#f5ac60", "#ebc050", "#50c79f", "#52b8e8", "#9885ff", "#ea88c3"];
export function Destaque({ id, nome, peer, fechar }: Destino & { peer: DmPeerRef }) {
  const ajustes = useSettingsStore(s => s.dmAgenda.itens[id]);
  const personalizada = aparenciaDoPar(peer).rgb;
  const [cor, mudar] = useState(ajustes?.etiqueta?.cor ?? personalizada ?? cores[5]!);
  const [opacidade, percentual] = useState(ajustes?.etiqueta?.opacidade ?? 90);
  function redefinir() {
    atualizarAgenda(a => {
      const { etiqueta: _fora, ...resto } = a.itens[id] ?? {};
      return { ...a, itens: { ...a.itens, [id]: resto } };
    });
    fechar();
  }
  return <Modal open title="Destaque" size="sm" onClose={fechar}>
    <div className="relative mb-5 overflow-hidden rounded-xl bg-surface-sidebar p-3 pl-4" style={{ backgroundImage: "linear-gradient(90deg," + cor + Math.round(opacidade * 0.43).toString(16).padStart(2, "0") + ", transparent)" }}>
      <span className="absolute inset-y-2 left-0 w-1 rounded-r" style={{ background: cor, opacity: opacidade / 100 }} />
      <DmPeerLabel peer={peer} conversationId={id} layout="stacked" />
    </div>
    <span className="text-caption text-text-secondary">Cor do contato</span>
    <div className="mt-2 mb-5 flex flex-wrap items-center gap-2">
      {cores.map(c => <button key={c} type="button" aria-label={"Cor " + c} aria-pressed={cor === c}
        className={cn("grid size-7 place-items-center rounded-full text-surface-app", cor === c && "ring-2 ring-text-primary ring-offset-2 ring-offset-surface-elevated")}
        style={{ background: c }} onClick={() => mudar(c)}>{cor === c && <Check size={16} />}</button>)}
      <input aria-label="Cor personalizada" type="color" value={cor} onChange={e => mudar(e.target.value)} className="size-8 cursor-pointer rounded bg-transparent" />
    </div>
    <label className="flex justify-between text-body text-text-primary" htmlFor="dm-opacidade">Opacidade <span className="tabular-nums">{opacidade}%</span></label>
    <input id="dm-opacidade" type="range" min={0} max={100} value={opacidade} onChange={e => percentual(Number(e.target.value))} className="my-2 w-full accent-accent-default" />
    <p className="text-caption text-text-secondary">Só você vê essa cor para {nome}. {ajustes?.favorito && "O padrão dos favoritos acompanha a cor do perfil com 90% de opacidade."}</p>
    <AcoesDoModal className="mt-5">
      {ajustes?.etiqueta && <Button variant="ghost" onClick={redefinir}>Usar padrão</Button>}
      <Button variant="secondary" onClick={fechar}>Cancelar</Button>
      <Button onClick={() => { preferencia(id, { etiqueta: { cor, opacidade } }); fechar(); }}>Salvar</Button>
    </AcoesDoModal>
  </Modal>;
}

export function MarcaDoContato({ peer, id }: { peer: DmPeerRef; id: string }) {
  const p = useSettingsStore(s => s.dmAgenda.itens[id]);
  if (!p?.favorito && !p?.etiqueta) return null;
  const token = corDoPar(peer.avatarColor);
  const cor = p.etiqueta?.cor ?? aparenciaDoPar(peer).rgb ?? "var(--color-" + (token === "accent" ? "avatar-accent" : token) + ")";
  const opacity = (p.etiqueta?.opacidade ?? 90) / 100;
  return <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-md" style={{ opacity }}>
    <span className="absolute inset-0" style={{ background: "linear-gradient(90deg, color-mix(in srgb," + cor + " 13%,transparent),transparent)" }} />
    <span className="absolute inset-y-3 left-0 w-0.5 rounded-r" style={{ background: cor }} />
  </span>;
}
