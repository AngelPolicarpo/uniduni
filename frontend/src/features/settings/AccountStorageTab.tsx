import { useEffect, useState } from "react";
import { Archive, ChevronDown, Film, Image, RotateCcw } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Checkbox } from "../../components/ui/Checkbox";
import { Select } from "../../components/ui/Select";
import { TextField } from "../../components/ui/TextField";
import { Toggle } from "../../components/ui/Toggle";
import { api } from "../../ipc/api";
import { formatFileSize } from "../../lib/format";
import { useCatalogo } from "../../store/recursosLocais";
import { exibirRegistro, MAX_PREVIA_MB, opcao, TIPOS, useCopias, useStorageStore, type Midia, type Tipo } from "../../store/storageStore";
import { useToastStore } from "../../store/toastStore";
import { SettingsSection } from "./SettingsLayout";

type Cache = Awaited<ReturnType<typeof api.storageResources>>;
type Linha = { id: string; tipo: Tipo; nome: string; detalhe?: string; conversa?: string; imagem?: string; texto?: string; grupo?: boolean; data?: number };

function Download({ tipo }: { tipo: Midia }) {
  const regra = useStorageStore((s) => s.midia[tipo]);
  const configurar = useStorageStore((s) => s.configurar);
  const [valor, mudar] = useState(String(regra.limite));
  const Icone = tipo === "image" ? Image : Film;
  const valido = Number.isInteger(Number(valor)) && Number(valor) >= 1 && Number(valor) <= 10240;
  return <div className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface-sidebar p-4">
    <h5 className="flex items-center gap-2 text-body-emphasis text-text-primary"><Icone size={17} className="text-accent-readable" />{TIPOS[tipo]}</h5>
    <Toggle label="Baixar automaticamente" checked={regra.automatico} onChange={(automatico) => configurar(tipo, { automatico })} />
    <TextField type="number" label="Aceitar até (MB)" value={valor} min={1} max={10240} step={1}
      onChange={(v) => { mudar(v); configurar(tipo, { limite: Number(v) }); }}
      onBlur={() => { if (!valido) mudar(String(regra.limite)); }}
      error={valido ? undefined : "Informe de 1 a 10.240 MB, sem decimais."} />
  </div>;
}

function Controles({ item, cache, salvar }: { item: Linha; cache: Cache | null; salvar: (id: string, valor: boolean | null) => void }) {
  const { id, tipo, nome, detalhe, imagem, conversa, texto, grupo } = item;
  const { exibir, preservar, definir, ocultoAte } = useStorageStore();
  const visivel = conversa && item.data !== undefined ? exibirRegistro({ exibir, ocultoAte }, conversa, id, item.data)
    : opcao(exibir, tipo, id, true);
  const arquivo = tipo !== "history" && tipo !== "avatar";
  const regras = arquivo ? cache?.preferences ?? {} : preservar;
  const guardar = (valor: boolean | null) => arquivo ? salvar(id, valor) : definir("preservar", id, valor);
  const personalizado = !grupo && (exibir[id] !== undefined || regras[id] !== undefined);
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border-subtle py-3 last:border-0">
    {imagem && <img className="size-8 rounded-lg object-cover" alt="" src={imagem} />}
    <div className="min-w-0 flex-1 basis-36">
      <p className="truncate text-body-emphasis text-text-primary" title={nome}>{nome}</p>
      {detalhe && <p className="text-caption text-text-secondary">{detalhe}</p>}
      {texto && <details className="mt-1 text-meta text-text-secondary">
        <summary className="cursor-pointer truncate" title="Expandir mensagem">{texto.slice(0, 90)}</summary>
        <p className="mt-1 whitespace-pre-wrap wrap-anywhere select-text">{texto}</p>
      </details>}
    </div>
    <div role="group" aria-label={nome} className="flex flex-wrap items-center gap-3">
      <Checkbox label="Exibir" checked={visivel} onChange={(v) => definir("exibir", id, v)} />
      <Checkbox label="Preservar" checked={opcao(regras, tipo, id, false, conversa)}
        disabled={arquivo && !cache} onChange={guardar} />
      {!grupo && <Button variant="icon" size="sm" aria-label="Usar padrão da categoria" title="Usar padrão da categoria"
        disabled={!personalizado} onClick={() => { definir("exibir", id, null); if (regras[id] !== undefined) guardar(null); }}>
        <RotateCcw size={15} />
      </Button>}
    </div>
  </div>;
}

function PorItem({ cache, salvar }: { cache: Cache | null; salvar: (id: string, valor: boolean | null) => void }) {
  const [filtro, filtrar] = useState("todos");
  const [busca, buscar] = useState("");
  const [quantos, limite] = useState(25);
  const { itens, conversas } = useCatalogo();
  const copias = useCopias((s) => s.itens);
  const linhas: Linha[] = (cache?.items ?? []).map((a) => ({ id: a.id, tipo: a.type, nome: a.name, detalhe: formatFileSize(a.sizeBytes) }));
  for (const [id, nome] of conversas) linhas.push({ id, nome, tipo: "history", detalhe: "Conversa inteira" });
  const unicos = new Map([...(copias ?? []), ...itens]);
  for (const c of [...unicos.values()].sort((a, b) => b.data - a.data)) {
    const data = c.data ? new Date(c.data).toLocaleString("pt-BR") : "Imagem de perfil";
    linhas.push({ ...c, detalhe: data + (copias?.has(c.id) ? " · Cópia local" : ""),
      ...(c.tipo === "avatar" ? { imagem: c.conteudo } : { texto: c.conteudo }) });
  }
  const termo = busca.toLocaleLowerCase().trim();
  const resultados = linhas.filter((x) => (filtro === "todos" || (filtro === "chat" ? x.id.startsWith("chat.") :
    filtro === "salvos" ? copias?.has(x.id) : x.tipo === filtro && !x.id.startsWith("chat."))) &&
    (!termo || [x.nome, x.texto].join(" ").toLocaleLowerCase().includes(termo)));
  return <div className="space-y-3">
    <div className="grid gap-3 tablet:grid-cols-2">
      <Select label="Tipo de recurso" value={filtro} onChange={(v) => { filtrar(v); limite(25); }} options={[
        { value: "todos", label: "Todos os recursos" },
        ...Object.entries(TIPOS).map(([value, label]) => ({ value, label: value === "history" ? "Mensagens" : label })),
        { value: "chat", label: "Conversas e canais" }, { value: "salvos", label: "Cópias de mensagens e avatares" },
      ]} />
      <TextField type="search" label="Buscar" placeholder="Nome ou mensagem" value={busca} onChange={(v) => { buscar(v); limite(25); }} />
    </div>
    <p className="text-caption text-text-secondary">Os ajustes individuais têm prioridade sobre a conversa e o tipo. Use a seta circular para voltar ao padrão.</p>
    {!resultados.length && <p className="py-4 text-center text-meta text-text-secondary">Nenhum recurso encontrado.</p>}
    <div>{resultados.slice(0, quantos).map((item) => <Controles key={item.id} item={item} cache={cache} salvar={salvar} />)}</div>
    {resultados.length > quantos && <Button variant="secondary" size="sm" onClick={() => limite(quantos + 25)}>Mostrar mais</Button>}
  </div>;
}

export function AccountStorageTab() {
  const [cache, carregar] = useState<Cache | null>(null);
  const [falha, avisar] = useState(false);
  const [aberto, abrir] = useState(false);
  const [consulta, atualizar] = useState(0);
  useEffect(() => {
    let saiu = false;
    void api.storageResources().then((r) => { if (!saiu) { carregar(r); avisar(false); } })
      .catch(() => { if (!saiu) avisar(true); });
    return () => { saiu = true; };
  }, [consulta]);

  function salvar(id: string, valor: boolean | null) {
    void api.storagePreserve(id, valor).then(() => {
      carregar((atual) => {
        if (!atual) return null;
        const preferences = { ...atual.preferences };
        if (valor === null) delete preferences[id]; else preferences[id] = valor;
        return { ...atual, preferences };
      });
    }).catch(() => useToastStore.getState().showToast("Não foi possível salvar a preferência.", "error"));
  }
  const tamanho = cache?.items.reduce((soma, a) => soma + a.sizeBytes, 0) ?? 0;
  return <>
    <SettingsSection title="Download de mídia" description="Com o download automático desligado, clique na mídia para baixá-la e exibi-la. O limite também vale para downloads manuais.">
      <div className="grid gap-3 tablet:grid-cols-2"><Download tipo="image" /><Download tipo="video" /></div>
      <p className="text-meta text-text-secondary">O download automático começa ao ver a mensagem. A prévia aceita até {MAX_PREVIA_MB} MB e depende do formato. Vídeos só tocam ao clicar.</p>
    </SettingsSection>
    <SettingsSection title="Gerenciar recursos" description="Estas escolhas valem para esta conta neste dispositivo. Ocultar o histórico mantém as próximas mensagens visíveis.">
      <div className="rounded-lg border border-border-default bg-surface-sidebar px-4">
        <div className="flex items-center gap-2 border-b border-border-default py-3 text-meta text-text-secondary">
          <Archive size={16} />
          {falha ? "Não foi possível consultar os arquivos." : cache ? `${formatFileSize(tamanho)} em ${cache.items.length} anexos locais` : "Consultando arquivos…"}
          <button className="ml-auto text-accent-readable hover:underline" onClick={() => atualizar(consulta + 1)}>Atualizar</button>
        </div>
        {(Object.keys(TIPOS) as Tipo[]).map((tipo) => <Controles key={tipo} item={{ id: tipo, tipo, nome: TIPOS[tipo], grupo: true }} cache={cache} salvar={salvar} />)}
      </div>
      <div className="space-y-2 text-meta text-text-secondary">
        <p>Preservar um anexo protege o download da limpeza automática do cache enquanto a mensagem existir e você tiver acesso.</p>
        <p>Preservar mensagens ou avatares cria uma cópia local dos textos e imagens carregados, inclusive os que você abrir depois. A cópia pode permanecer após a exclusão do original. Desmarque para remover a cópia local.</p>
      </div>
      <button type="button" className="flex w-full items-center justify-between rounded-md bg-surface-elevated p-3 text-body-emphasis text-text-primary hover:bg-border-default"
        aria-expanded={aberto} onClick={() => abrir(!aberto)}>Gerenciar por item <ChevronDown size={17} className={aberto ? "rotate-180" : ""} /></button>
      {aberto && <PorItem cache={cache} salvar={salvar} />}
    </SettingsSection>
  </>;
}
