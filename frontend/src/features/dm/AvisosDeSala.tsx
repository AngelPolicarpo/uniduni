import { useEffect, useState } from "react";
import { BellOff, Phone, PhoneIncoming } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { pararSom, tocarSom } from "../../live/sons";
import { useCommunityStore } from "../../store/communityStore";
import { useDmCallStore } from "../../store/dmCallStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";
import { useDialogoDeChamada } from "./useDialogoDeChamada";
import { ligarSala } from "./salaPrivada";
import { idSala, preferencia } from "./agenda";

function Cartao({ id, nome, dispensar }: { id: string; nome: string; dispensar: () => void }) {
  const ref = useDialogoDeChamada();
  useEffect(() => {
    tocarSom("chamada-recebida");
    return () => {
      if (useDmCallStore.getState().estado !== "recebendo") pararSom("chamada-recebida");
    };
  }, []);
  return <dialog ref={ref} aria-label={"Chamada em " + nome} tabIndex={-1} onCancel={e => { e.preventDefault(); dispensar(); }}
    className="app-no-drag fixed inset-x-4 top-12 bottom-auto z-[70] mx-auto my-0 h-auto w-auto max-w-[calc(100vw-32px)] overflow-visible border-0 bg-transparent p-0 text-text-primary backdrop:bg-transparent focus:outline-none tablet:w-[370px]">
    <div className="flex animate-call-in flex-col gap-4 rounded-2xl border border-border-default bg-surface-elevated p-4 shadow-elevated">
      <div className="flex items-center gap-3">
        <span className="relative grid size-11 shrink-0 place-items-center rounded-xl bg-presence-online/15 text-presence-online">
          <span className="absolute inset-0 animate-call-ring rounded-xl border border-presence-online"/><PhoneIncoming size={21}/>
        </span>
        <div className="min-w-0">
          <p className="text-caption text-text-secondary">Chamada em sala privada</p>
          <h2 className="truncate text-heading-3">{nome}</h2>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost" leadingIcon={<BellOff size={15}/>} onClick={dispensar}>Parar de tocar</Button>
        <Button size="sm" leadingIcon={<Phone size={15}/>} onClick={() => { dispensar(); void ligarSala(id); }}>Entrar na chamada</Button>
      </div>
    </div>
  </dialog>;
}

// Uma única transição de sala vazia para ocupada por chamada. Quem dispensou o aviso
// continua vendo a chamada na lista, sem outro toque a cada participante que entra.
export function AvisosDeSala() {
  // A ordem acompanha tanto as mensagens quanto as ligações atendidas. Dispensar
  // ou perder um aviso não deve empurrar outras conversas para baixo.
  useEffect(() => useDmCallStore.subscribe((agora, antes) => {
    if (agora.conversationId && agora.estado === "na-chamada" && antes.estado !== "na-chamada")
      preferencia(agora.conversationId, { chamada: Date.now() });
  }), []);
  useEffect(() => useVoiceStore.subscribe((agora, antes) => {
    const id = agora.communityId;
    if (id && agora.channelId && agora.stage === "connected" && !agora.semChamada &&
      (antes.communityId !== id || antes.stage !== "connected") && useCommunityStore.getState().remote.communities[id]?.room)
      preferencia(idSala(id), { chamada: Date.now() });
  }), []);
  const [aviso, mostrar] = useState<{ id: string; canal: string } | null>(null);
  const ocupado = useVoiceStore(s => !!s.channelId);
  const direta = useDmCallStore(s => !!s.conversationId);
  const habilitado = useSettingsStore(s => s.notificationsEnabled);
  const sala = useCommunityStore(s => aviso ? s.remote.communities[aviso.id] : undefined);
  const disponivel = !!sala && !sala.removedReason && !sala.endedAt;
  const chamando = useCommunityStore(s => aviso && !!s.remote.channels[aviso.canal]?.voiceParticipantCount &&
    !Object.values(s.remote.channels).some(c => c.communityId === aviso.id && c.type === "text" && c.muted));
  useEffect(() => useCommunityStore.subscribe(({ remote }, antes) => {
    if (antes.remote.channels === remote.channels || !remote.euId || !useSettingsStore.getState().notificationsEnabled ||
      useVoiceStore.getState().channelId || useDmCallStore.getState().conversationId) return;
    for (const c of Object.values(remote.channels)) {
      if (c.type !== "voice" || !c.voiceParticipantCount || antes.remote.channels[c.id]?.voiceParticipantCount) continue;
      const grupo = remote.communities[c.communityId];
      if (!grupo?.room || grupo.endedAt || grupo.removedReason || c.voiceParticipantIds?.includes(remote.euId)) continue;
      if (Object.values(remote.channels).some(ch => ch.communityId === grupo.id && ch.type === "text" && ch.muted)) continue;
      mostrar({ id: grupo.id, canal: c.id });
      break;
    }
  }), []);
  useEffect(() => {
    if (!aviso) return;
    if (ocupado || direta || !habilitado || !chamando || !disponivel) {
      mostrar(null);
      return;
    }
    const timer = setTimeout(() => mostrar(null), 30_000);
    return () => clearTimeout(timer);
  }, [aviso, ocupado, direta, habilitado, chamando, disponivel]);
  return aviso && sala && chamando && !ocupado && !direta && habilitado ?
    <Cartao key={aviso.canal} id={sala.id} nome={sala.name} dispensar={() => mostrar(null)} /> : null;
}
