import { useState } from "react";
import { Select } from "../../components/ui/Select";
import { SettingsSection } from "./SettingsLayout";
import { useSettingsStore } from "../../store/settingsStore";
import type { PreferenciasDeVideo } from "../../live/distribuicao/banda";

function Limite({ nome, valor, ajustar }: { nome: string; valor: number | null; ajustar(n: number | null): void }) {
  const [texto, editar] = useState(String(valor ?? 5));
  const n = Number(texto);
  const valido = Number.isInteger(n) && n >= 1 && n <= 100;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Select label={nome} value={valor === null ? "auto" : "fixo"}
        onChange={v => ajustar(v === "auto" ? null : valido ? n : 5)}
        options={[{ value: "auto", label: "Automático" }, { value: "fixo", label: "Personalizado" }]} />
      {valor !== null && <label className="flex items-center gap-2 text-meta text-text-secondary">
        <input type="number" aria-label={nome + " em Mbps"} min={1} max={100} step={1} value={texto}
          className="h-10 min-w-0 flex-1 rounded-md border border-border-default bg-surface-sidebar px-3 text-body text-text-primary focus:border-accent-default"
          onChange={e => {
            editar(e.target.value);
            const v = e.target.valueAsNumber;
            if (Number.isInteger(v) && v >= 1 && v <= 100) ajustar(v);
          }}
          aria-invalid={!valido} onBlur={() => editar(String(valor))} />
        Mbps
      </label>}
      {valor !== null && !valido && <span role="alert" className="text-meta text-feedback-danger">Use de 1 a 100 Mbps.</span>}
    </div>
  );
}

export function RedeDeVideo() {
  const p = useSettingsStore(s => s.redeDeVideo);
  const ajustar = useSettingsStore(s => s.ajustarRedeDeVideo);
  return (
    <SettingsSection title="Vídeo nas chamadas em grupo">
      <div className="grid grid-cols-1 gap-3 min-[800px]:grid-cols-2">
        <Select label="Prioridade" options={[
          { value: "preservar", label: "Poupar conexão" },
          { value: "equilibrar", label: "Equilibrada" },
          { value: "qualidade", label: "Maior qualidade" },
        ]} value={p.prioridade} onChange={v => ajustar({ prioridade: v as PreferenciasDeVideo["prioridade"] })} />
        <Limite nome="Limite de upload" valor={p.envio} ajustar={envio => ajustar({ envio })} />
      </div>
      <p className="text-meta text-text-tertiary">
        O vídeo se ajusta à conexão e dá prioridade à voz. O limite orienta o envio de câmera, tela e retransmissões. O áudio continua mesmo se ultrapassar esse valor.
      </p>
      <div className="mt-2 grid grid-cols-1 gap-3 min-[800px]:grid-cols-2">
        <Select label="Ajudar a distribuir telas" value={p.colaborar}
          options={[
            { value: "nunca", label: "Desativado" },
            { value: "assistindo", label: "Só enquanto assisto" },
            { value: "chamada", label: "Na chamada, mesmo sem assistir" },
          ]} onChange={v => ajustar({ colaborar: v as PreferenciasDeVideo["colaborar"] })} />
        {p.colaborar !== "nunca" &&
          <Limite nome="Limite para retransmitir" valor={p.repasse} ajustar={repasse => ajustar({ repasse })} />}
      </div>
      <p className="text-meta text-text-tertiary">
        {p.colaborar === "nunca"
          ? "Você não usa seu upload para retransmitir telas de outras pessoas."
          : p.colaborar === "assistindo"
            ? "Enquanto assiste, você pode usar parte do seu upload para repassar o vídeo a até duas pessoas da chamada. Ocultar o vídeo interrompe a ajuda."
            : "Mesmo sem assistir, você pode usar parte do seu upload para repassar o vídeo criptografado a até duas pessoas da chamada."}
      </p>
    </SettingsSection>
  );
}
