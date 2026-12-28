import { useEffect, useState } from "react";
import { Button } from "../../components/ui/Button";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { ehHistorica, soEu } from "../../components/shell/estadoDaComunidade";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { explicarFalha, motivoDaRecusa } from "../../live/recusas";
import { sincronizarComunidades } from "../../live/sincronizacao";
import { useNaoChegaram } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import type { Community } from "../../domain/types";
import { ExcluirCopiaModal } from "../moderation/ExcluirCopiaModal";
import { textoDoRelogio } from "./avisoDeRelogio";

/** Alcançar os outros costuma levar um instante: a faixa só aparece quando demora. */
const DEMORA_MS = 1_500;

function useSeDemorar(ativo: boolean): boolean {
  const [demorou, setDemorou] = useState(false);
  useEffect(() => {
    if (!ativo) return;
    const timer = setTimeout(() => setDemorou(true), DEMORA_MS);
    return () => {
      clearTimeout(timer);
      setDemorou(false);
    };
  }, [ativo]);
  return ativo && demorou;
}

/**
 * §9 2.1 · §11 B4 — o que a pessoa precisa saber da ligação desta comunidade, uma faixa por vez: a
 * que mais importa. Não ter ninguém online não impede nada, e a faixa diz isso: o que se escreve
 * fica gravado aqui e chega quando alguém aparecer.
 */
export function AvisoDaLigacao({ community }: { community: Community }) {
  const { status, syncing, outdatedPeers = 0, reason } = community.connection;
  const naoChegaram = useNaoChegaram(community.id);
  const alcancando = useSeDemorar(syncing !== undefined);
  // Encerrada ou deixada para trás: quem explica é o cabeçalho de U-16/U-17.
  if (ehHistorica(community)) return null;

  return (
    <>
      {status === "elsewhere" ? (
        <NoutroComputador community={community} />
      ) : status === "failed" ? (
        <NaoAbriu community={community} motivo={reason} />
      ) : status === "incompatible" ? (
        <StatusBanner tone="degraded">
          Quem está online usa uma versão mais nova do Uniduni. Atualize o seu para voltar a receber
          e enviar mensagens em {community.name}.
        </StatusBanner>
      ) : alcancando && syncing !== undefined ? (
        <StatusBanner tone="reconnecting">
          Recebendo o que aconteceu enquanto você estava fora…{" "}
          {Math.min(99, Math.floor((100 * syncing.done) / Math.max(1, syncing.total)))}%
        </StatusBanner>
      ) : status === "connected" && outdatedPeers > 0 ? (
        <StatusBanner tone="degraded">
          {outdatedPeers === 1
            ? "Uma pessoa online usa uma versão antiga do Uniduni e só recebe o que você escreve depois de atualizar."
            : `${outdatedPeers} pessoas online usam uma versão antiga do Uniduni e só recebem o que você escreve depois de atualizar.`}
        </StatusBanner>
      ) : status === "alone" && !soEu(community) ? (
        <StatusBanner tone="offline">
          Ninguém mais de {community.name} está online. O que você escrever chega quando alguém
          aparecer.
          {naoChegaram > 0 &&
            ` ${naoChegaram === 1 ? "Uma mensagem sua ainda espera por isso." : `${naoChegaram} mensagens suas ainda esperam por isso.`}`}
        </StatusBanner>
      ) : null}

      {community.clockSkewMs !== undefined && (
        <StatusBanner tone="degraded">{textoDoRelogio(community.clockSkewMs)}</StatusBanner>
      )}
    </>
  );
}

/** Esta conta está em uso em outro computador, e dois não escrevem ao mesmo tempo. */
function NoutroComputador({ community }: { community: Community }) {
  const [voltando, setVoltando] = useState(false);
  const showToast = useToastStore((s) => s.showToast);

  async function usarAqui(): Promise<void> {
    setVoltando(true);
    try {
      await api.communityUseHere(community.id);
      // O botão some quando a ligação mudar; até lá, espera.
    } catch (e) {
      showToast(motivoDaRecusa(codigoDoErro(e)), "error");
      setVoltando(false);
    }
  }

  return (
    <StatusBanner tone="degraded">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-60 flex-1">
          Você está usando esta conta em outro computador, e {community.name} fica parada neste. Para
          voltar a usá-la aqui, feche o Uniduni no outro.
        </p>
        <Button variant="secondary" size="sm" loading={voltando} onClick={() => void usarAqui()}>
          Usar neste computador
        </Button>
      </div>
    </StatusBanner>
  );
}

function NaoAbriu({ community, motivo }: { community: Community; motivo: string | undefined }) {
  const [tentando, setTentando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const showToast = useToastStore((s) => s.showToast);

  async function tentar(): Promise<void> {
    setTentando(true);
    try {
      // Main-confirmed (§15.3): o diálogo do sistema diz o que vai ser feito.
      await api.coreReproject(community.id);
      await sincronizarComunidades();
    } catch (e) {
      if (codigoDoErro(e) !== "E_CANCELLED") showToast(motivoDaRecusa(codigoDoErro(e)), "error");
    } finally {
      setTentando(false);
    }
  }

  return (
    <>
      <StatusBanner tone="failed">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="min-w-60 flex-1">
            Não foi possível abrir {community.name} neste computador
            {motivo !== undefined && ` (${explicarFalha(motivo)})`}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" loading={tentando} onClick={() => void tentar()}>
              Tentar de novo
            </Button>
            <Button variant="secondary" size="sm" disabled={tentando} onClick={() => setExcluindo(true)}>
              Excluir cópia
            </Button>
          </div>
        </div>
      </StatusBanner>
      {excluindo && <ExcluirCopiaModal community={community} onClose={() => setExcluindo(false)} />}
    </>
  );
}
