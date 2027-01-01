import { useState } from "react";
import { Popover } from "../../components/ui/Popover";
import { ChevronDown, Network, Radio, Volume2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { useFindMember, rotuloOuChave } from "../../store/communityStore";
import { useShareHealth, type ActiveShare, type ShareQuality } from "../../store/voiceStore";

/** §17.5 — os três perfis normativos. Não existe "auto": a degradação é do sistema. */
const QUALITY_LABEL: Record<ShareQuality, string> = {
  high: "Alta",
  balanced: "Equilibrada",
  low: "Baixa",
};

const SELO = "inline-flex h-8 min-w-0 items-center gap-2 rounded-lg border border-border-default bg-surface-app/90 px-2.5 text-meta";
const mbps = (k: number) => (k / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " Mbps";

export interface ShareStatusChipsProps {
  /** De quem é esta tela. */
  titulo: string;
  /** Com outra ao lado, o dono fica à vista mesmo com os controles sumidos. */
  tituloFixo: boolean;
  communityId: string;
  share: ActiveShare;
  isPresenter: boolean;
  aoVivo: boolean;
  /** Classe da camada que some junto com o resto dos controles. */
  camada: string;
  aoAbrir: (aberto: boolean) => void;
}

/** A lista de espectadores e as medições só ocupam espaço a pedido. */
export function ShareStatusChips({
  titulo, tituloFixo, communityId, share, isPresenter, aoVivo, camada, aoAbrir,
}: ShareStatusChipsProps) {
  const findMember = useFindMember();
  const saude = useShareHealth();
  const [ancora, definirAncora] = useState<HTMLElement | null>(null);
  const abrir = (el: HTMLElement | null) => {
    definirAncora(el);
    aoAbrir(!!el);
  };
  const d = share.distribuicao;
  const ajudantes = d?.colaboradores.length ?? 0;
  const cooperando = !!(ajudantes || share.recebendoViaPar);
  const tipo = cooperando ? "Distribuição cooperativa" : "Transmissão direta";
  const Icone = cooperando ? Network : Radio;
  const audio = isPresenter && aoVivo && share.comAudio;
  const quantidade = `${share.viewerCount} ${share.viewerCount === 1 ? "espectador" : "espectadores"}`;

  return (
    <>
      <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap items-center gap-1.5">
        <span className={cn(SELO, "max-w-full truncate text-text-primary", !tituloFixo && camada)}>{titulo}</span>
        {isPresenter ? (
          <button type="button" aria-haspopup="dialog" aria-expanded={!!ancora}
            aria-label={`Detalhes da transmissão · ${quantidade}`}
            onClick={e => abrir(ancora ? null : e.currentTarget)}
            className={cn(SELO, "max-w-full text-text-secondary hover:bg-surface-elevated hover:text-text-primary", camada)}>
            <Icone size={15} aria-hidden className={cn("shrink-0", cooperando && "text-accent-readable")} />
            <span className="sr-only">{tipo}</span>
            <span className="truncate">
              {quantidade}
              {!!ajudantes && ` · ${ajudantes} ${ajudantes === 1 ? "colaborador" : "colaboradores"}`}
            </span>
            {audio && <Volume2 size={14} aria-label="Com áudio" className="shrink-0" />}
            <ChevronDown size={14} aria-hidden className={cn("shrink-0", ancora && "rotate-180")} />
          </button>
        ) : aoVivo && (
          <span className={cn(SELO, "max-w-full text-text-secondary", camada)}>
            <Icone size={15} aria-hidden className="shrink-0" />
            <span className="truncate">{tipo}{!!share.repassando && ` · Retransmitindo para ${share.repassando}`}</span>
          </span>
        )}
      </div>
      {ancora && (
        <Popover label="Detalhes da transmissão" anchor={ancora} placement="below" onClose={() => abrir(null)}>
          <div className="flex flex-col gap-3 p-4 text-meta text-text-secondary">
            <div>
              <h3 className="text-body font-semibold text-text-primary">{tipo}</h3>
              {share.sourceLabel && <p className="mt-0.5 truncate">{share.sourceLabel}</p>}
            </div>
            {d && (
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 tabular-nums">
                <dt>Upload da chamada</dt><dd className="text-right text-text-primary">{mbps(d.kbps)}</dd>
                <dt>Disponível para a tela</dt><dd className="text-right text-text-primary">{mbps(d.teto)}</dd>
                {!!d.atendidos.length && <><dt>Via colaboradores</dt><dd className="text-right">{d.atendidos.length} de {share.viewerCount}</dd></>}
              </dl>
            )}
            {saude.length > 0 && (
              <div className="border-t border-border-default pt-3">
                <p className="mb-1 font-semibold text-text-primary">{quantidade}</p>
                <ul aria-label="Conexão de quem assiste" className="max-h-52 overflow-y-auto">
                  {saude.map(v => (
                    <li key={v.key} className="flex items-center gap-1 py-1.5">
                      <span className="mr-auto truncate text-text-primary">{rotuloOuChave(findMember(communityId, v.key), v.key)}</span>
                      {d?.colaboradores.includes(v.key.toLowerCase()) ? <span className="text-accent-readable">Colaborando</span>
                        : d?.atendidos.includes(v.key.toLowerCase()) ? <span>Via colaborador</span> : <span className="shrink-0 tabular-nums">
                        {v.rttMs === undefined ? "—" : `${Math.round(v.rttMs)} ms`} ·{" "}
                        {v.lossPct === undefined ? "—" : `${v.lossPct.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`} ·{" "}
                        {QUALITY_LABEL[v.quality]}
                      </span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}
