import { useState } from "react";
import { Check, Copy, FolderInput, LockKeyhole, MoreHorizontal, Phone, Pin, PinOff, UsersRound } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { TextField } from "../../components/ui/TextField";
import { Menu } from "../../components/ui/Menu";
import { useContextMenu } from "../../components/shell/useContextMenu";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { cn } from "../../lib/cn";
import { copiarTexto } from "../../lib/copiar";
import { formatListTimestamp } from "../../lib/format";
import { api } from "../../ipc/api";
import { useSessao } from "../../live/sessao";
import { abrirComunidade, sincronizarComunidades } from "../../live/sincronizacao";
import { linkDeConvite } from "../../mocks/dataset";
import { useSettingsStore } from "../../store/settingsStore";
import { useCommunityStore } from "../../store/communityStore";
import { useVoiceStore } from "../../store/voiceStore";
import { useToastStore } from "../../store/toastStore";
import type { Community } from "../../domain/types";
import { atividade, formatoArrasto, idSala, preferencia } from "./agenda";
import { abrirSala, erroDaSala, useVozDaSala } from "./salaPrivada";
import { MoverPara } from "./Organizar";

type Fechar = { fechar: () => void };
export function ConviteSala({ codigo }: { codigo: string }) {
  const link = linkDeConvite(codigo);
  const [copiado, marcar] = useState(false);
  return <div className="flex flex-col gap-3">
    <p className="text-body text-text-secondary">Envie este convite somente às pessoas que você quer na sala. Quem entrar poderá ler o histórico.</p>
    <label className="flex flex-col gap-1.5 text-caption text-text-secondary">Link de convite
      <input readOnly value={link} onFocus={e => e.target.select()} className="rounded-lg border border-border-default bg-surface-app p-3 font-mono text-body text-text-primary" />
    </label>
    <Button variant="secondary" leadingIcon={copiado ? <Check size={16}/> : <Copy size={16}/>}
      onClick={async () => {
        const ok = await copiarTexto(link);
        marcar(ok);
        if (!ok) useToastStore.getState().showToast("Selecione o link e pressione Ctrl+C para copiar.", "info");
      }}>{copiado ? "Link copiado" : "Copiar link"}</Button>
  </div>;
}

export function NovaSala({ fechar }: Fechar) {
  const [nome, mudar] = useState("");
  const [criada, salvar] = useState<{communityId: string; defaultChannelId: string} | null>(null);
  const [codigo, mostrar] = useState("");
  const [erro, falhou] = useState("");
  const [ocupada, esperar] = useState(false);
  const abrir = () => {
    if (ocupada) return;
    fechar();
    if (criada) abrirSala(criada.communityId, criada.defaultChannelId);
  };
  async function criar() {
    if (ocupada || !nome.trim()) return;
    esperar(true); falhou("");
    try {
      const sala = criada ?? await useSessao.getState().criarComunidade({ name: nome.trim(), iconColor: 7, privateRoom: true });
      salvar(sala);
      await sincronizarComunidades();
      await abrirComunidade(sala.communityId);
      const convite = await api.inviteCreate({ communityId: sala.communityId, maxUses: 9 });
      mostrar(convite.code);
    } catch (e) { falhou(erroDaSala(e)); }
    finally { esperar(false); }
  }
  return <Modal title={criada ? "Sua sala está pronta" : "Criar sala privada"} open size="sm" onClose={abrir}>
    <div className="mb-5 flex items-center gap-3 rounded-xl border border-accent-default/20 bg-accent-muted-bg p-4">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-default text-text-on-accent"><UsersRound size={23}/></span>
      <div className="min-w-0">
        <p className="truncate text-body-emphasis text-text-primary">{criada ? nome : "Até 10 pessoas, incluindo você"}</p>
        <p className="mt-1 flex items-center gap-1 text-caption text-text-secondary"><LockKeyhole size={12}/> Entrada por convite</p>
      </div>
    </div>
    <form onSubmit={e => { e.preventDefault(); if (!codigo) void criar(); }}>
      {!criada && <TextField label="Nome da sala" value={nome} onChange={mudar} limiteCp={48} disabled={ocupada} autoFocus
        placeholder="Ex. Clube do livro" hint="Você entra como líder e pode transferir a liderança depois." />}
      {codigo && <ConviteSala codigo={codigo} />}
      {erro && <p className="mt-2 text-caption text-feedback-danger" role="alert">{erro}</p>}
      <AcoesDoModal className="mt-6">
        {!codigo && <Button type="button" disabled={ocupada} variant="ghost" onClick={abrir}>{criada ? "Abrir sala" : "Cancelar"}</Button>}
        {codigo ? <Button type="button" onClick={abrir}>Abrir sala</Button> :
          <Button type="submit" disabled={ocupada || !nome.trim()}>{ocupada ? "Preparando…" : criada ? "Gerar convite" : "Criar sala"}</Button>}
      </AcoesDoModal>
    </form>
  </Modal>;
}

export function ItemSala({ sala, ativa }: { sala: Community; ativa: boolean }) {
  const id = idSala(sala.id);
  const preferencias = useSettingsStore(s => s.dmAgenda.itens[id]);
  const fixada = preferencias?.fixado;
  const [mover, abrir] = useState(false);
  const menu = useContextMenu();
  const gesto = useGestoDeContexto(menu.abrirNoPonto);
  const voz = useVozDaSala(sala.id);
  const ligada = useVoiceStore(s => s.communityId === sala.id && !!s.channelId);
  const emChamada = ligada || !!voz?.voiceParticipantCount;
  const naoLidas = useCommunityStore(s => Object.values(s.remote.channels).reduce((n, ch) => n + (ch.communityId === sala.id && !ch.muted ? ch.unreadCount : 0), 0));
  return <li className="group relative" {...gesto} draggable onDragStart={e => {
    e.dataTransfer.setData(formatoArrasto, id); e.dataTransfer.effectAllowed = "move";
  }}>
    <button type="button" aria-label={"Sala privada " + sala.name} data-linha-da-lista={id} aria-current={ativa ? "true" : undefined}
      className="conversation-item"
      onClick={() => {
        useVoiceStore.getState().setExpanded(false);
        abrirSala(sala.id);
      }}>
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-md", emChamada ? "bg-presence-online/15 text-presence-online" : "bg-accent-muted-bg text-accent-readable")}>
        {emChamada ? <Phone size={18}/> : <UsersRound size={18}/>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-body-emphasis text-text-primary">
          <span data-nome className="truncate" title={sala.name}>{sala.name}</span>
          {fixada && <Pin size={13} aria-label="Fixada" className="shrink-0 text-accent-readable" />}
          <span className={cn("ml-auto shrink-0 text-meta text-text-tertiary tabular-nums group-hover:invisible group-has-focus-visible:invisible",
            menu.open && "invisible")}>{formatListTimestamp(new Date(atividade(sala.room!.activity, preferencias)))}</span>
        </span>
        <span className={cn("flex items-center gap-1.5 text-meta", emChamada ? "text-presence-online" : "text-text-secondary")}>
          <LockKeyhole size={12} className="shrink-0"/>
          <span className="truncate">{sala.removedReason ? "Sem acesso" : sala.endedAt ? "Encerrada" : emChamada ? "Em chamada" : "Sala privada"}</span>
          <span className="mr-auto shrink-0 text-text-tertiary tabular-nums">· {sala.memberCount}/10</span>
          {naoLidas > 0 && <Badge count={naoLidas}/>}
        </span>
      </span>
    </button>
    <button type="button" aria-expanded={menu.open} aria-haspopup="menu"
      className="absolute top-1 right-1 grid size-8 place-items-center rounded-md text-text-secondary opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 hover:bg-surface-elevated aria-expanded:opacity-100 focus-visible:bg-surface-elevated"
      aria-label={"Opções da sala " + sala.name} data-acao-da-linha onClick={menu.toggle}><MoreHorizontal size={16}/></button>
    <Menu open={menu.open} onClose={menu.close} ponto={menu.ponto} side="bottom" label="Opções da sala" items={[
      { id: "fixar", label: fixada ? "Desafixar sala" : "Fixar sala", icon: fixada ? <PinOff size={16}/> : <Pin size={16}/>, onSelect: () => preferencia(id, { fixado: !fixada }) },
      { id: "mover", label: "Mover para categoria", icon: <FolderInput size={16}/>, onSelect: () => abrir(true) },
    ]}/>
    {mover && <MoverPara id={id} nome={sala.name} fechar={() => abrir(false)} />}
  </li>;
}
