import { useState } from "react";
import { MicOff, PhoneOff } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { useCommunityStore, useMemberLabel } from "../../store/communityStore";
import { aceitaDestino, aplicar, gerenciarVoz, gesto, soltar, useMudo, type Alvo, type Pedido } from "./moderacaoDeVoz";

export function AcoesAoSoltar() {
  const p = gesto((s) => s.pessoa);
  const sobre = gesto((s) => s.sobre);
  const mudo = useMudo(p);
  if (!p) return null;
  const classe = "flex flex-1 flex-col items-center gap-1 rounded-md border border-dashed border-border-strong p-2 text-caption ";
  return <div className="shrink-0 space-y-2 p-2 text-center text-meta text-text-secondary">
    Solte em outro canal ou aqui
    <div className="mt-2 flex gap-1">
      {!mudo && <div className={classe + (sobre === "mute" ? "bg-surface-elevated" : "")}
        {...soltar("mute", (alvo) => void aplicar({ ...alvo, action: "mute" }))}><MicOff size={16} />Silenciar</div>}
      <div className={classe + (sobre === "disconnect" ? "bg-danger-action text-white" : "")}
        {...soltar("disconnect", (alvo) => gerenciarVoz(alvo, true))}><PhoneOff size={16} />Desconectar</div>
    </div>
  </div>;
}

function Painel({ alvo }: { alvo: Alvo }) {
  const [escolha, escolher] = useState("");
  const confirmar = gesto((s) => s.confirmar);
  const nome = useMemberLabel(alvo.communityId, alvo.identityKey);
  const mudo = useMudo(alvo);
  const s = useCommunityStore();
  const canais = Object.values(s.remote.channels).filter((c) => aceitaDestino(s, alvo, c));
  const destino = canais.find((c) => c.id === escolha) ?? canais[0];
  const sair = () => gesto.setState({ painel: null, confirmar: false });
  function executar(p: Pedido) { sair(); void aplicar(p); }
  return <Modal open onClose={sair} title={confirmar ? "Desconectar da voz?" : "Gerenciar na voz"}>
    <div className="space-y-4 text-body text-text-secondary">
      <p className="break-words"><strong className="text-text-primary">{nome}</strong> · {s.remote.channels[alvo.channelId]?.name}</p>
      {confirmar ? <>
        <p>A pessoa sai da chamada e poderá entrar novamente.</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={sair}>Cancelar</Button>
          <Button variant="danger" onClick={() => executar({ ...alvo, action: "disconnect" })}>Desconectar</Button>
        </div>
      </> : <>
        {destino && <>
          <Select label="Mover para" options={canais.map((c) => ({ label: c.name, value: c.id }))}
            value={destino.id} onChange={escolher} hint="Microfone, câmera e transmissão ficam desligados ao mudar." />
          <Button onClick={() => executar({ ...alvo, action: "move", destination: destino.id })}>Mover</Button>
        </>}
        <div className="flex flex-wrap gap-2 border-t border-border-default pt-4">
          {!mudo && <Button variant="secondary" onClick={() => executar({ ...alvo, action: "mute" })}>Silenciar</Button>}
          <Button variant="danger" onClick={() => gerenciarVoz(alvo, true)}>Desconectar da voz</Button>
        </div>
      </>}
    </div>
  </Modal>;
}

export function GestaoDaVoz() {
  const alvo = gesto((s) => s.painel);
  return alvo ? <Painel alvo={alvo} /> : null;
}
