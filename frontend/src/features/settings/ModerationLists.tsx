import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ShieldOff, TimerOff } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Skeleton } from "../../components/ui/Skeleton";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { formatCountdown, formatRelativeTime, formatTimeUntil } from "../../lib/format";
import { dicaSemHost, motivoDaRecusa } from "../../live/recusas";
import { sincronizarMembros, sincronizarModeracao } from "../../live/sincronizacao";
import { useHostStatus } from "../../store/connectionStore";
import type { BanRecord, TimeoutRecord } from "../../store/moderationStore";
import { useToastStore } from "../../store/toastStore";
import type { Community } from "../../domain/types";
import { SettingsRow } from "./SettingsLayout";

interface ListaProps<T> {
  community: Community;
  registros: T[];
  /** A primeira leitura desde a abertura já voltou: antes dela, vazio não quer dizer "ninguém". */
  lido: boolean;
  /** A permissão de ESCRITA (§9.1): quem só lê não vê botão nenhum (§15). */
  podeDesfazer: boolean;
}

/** Banidos vivos (§10, 3.3). */
export function ModerationBans({ community, registros, lido, podeDesfazer }: ListaProps<BanRecord>) {
  const { emCurso, semHost, desfazer, motivo } = useDesfazer(community, podeDesfazer);
  return (
    <div className="flex flex-col gap-3">
      {/* Nota de honestidade fixa, nunca escondida num tooltip (§10). */}
      <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
        Banir impede a entrada com esta identidade específica. Como não há autoridade central, a
        pessoa pode tecnicamente voltar com uma identidade nova através de outro convite.
      </p>
      {motivo}
      {registros.length === 0 ? (
        lido ? (
          <EmptyState icon={ShieldOff} title="Nenhum banimento ativo">
            {`Quem for banido de ${community.name} aparece aqui.`}
          </EmptyState>
        ) : (
          <Esperando />
        )
      ) : (
        <ul className="flex flex-col gap-2">
          {registros.map((ban) => (
            <Punicao key={ban.identityId} registro={ban} detalhe={formatRelativeTime(ban.at)}>
              {podeDesfazer && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Revogar banimento de ${ban.label}`}
                  loading={emCurso === ban.identityId}
                  disabled={semHost || (emCurso !== null && emCurso !== ban.identityId)}
                  onClick={() =>
                    desfazer(
                      ban.identityId,
                      () => api.modRevokeBan({ communityId: community.id, targetKey: ban.identityId }),
                      `Banimento de ${ban.label} revogado. As mensagens voltam a aparecer.`,
                    )
                  }
                >
                  Revogar banimento
                </Button>
              )}
            </Punicao>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Timeouts que ainda valem (§10, 3.3), com o tempo que falta. */
export function ModerationTimeouts({ community, registros, lido, podeDesfazer }: ListaProps<TimeoutRecord>) {
  const { emCurso, semHost, desfazer, motivo } = useDesfazer(community, podeDesfazer);
  return (
    <div className="flex flex-col gap-3">
      {motivo}
      {registros.length === 0 ? (
        lido ? (
          <EmptyState icon={TimerOff} title="Nenhum timeout ativo">
            {`Quando alguém receber um timeout em ${community.name}, você verá aqui quanto tempo falta para terminar.`}
          </EmptyState>
        ) : (
          <Esperando />
        )
      ) : (
        <ul className="flex flex-col gap-2">
          {registros.map((timeout) => (
            <Punicao
              key={timeout.identityId}
              registro={timeout}
              detalhe={<QuantoFalta until={timeout.until} />}
            >
              {podeDesfazer && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remover timeout de ${timeout.label}`}
                  loading={emCurso === timeout.identityId}
                  disabled={semHost || (emCurso !== null && emCurso !== timeout.identityId)}
                  onClick={() =>
                    desfazer(
                      timeout.identityId,
                      () => api.modRemoveTimeout({ communityId: community.id, targetKey: timeout.identityId }),
                      `Timeout de ${timeout.label} removido`,
                    )
                  }
                >
                  Remover timeout
                </Button>
              )}
            </Punicao>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Revogar e remover: uma escrita por vez, com o botão ocupado até a linha sair da lista. */
function useDesfazer(community: Community, podeDesfazer: boolean) {
  const hostStatus = useHostStatus(community);
  const semHost = hostStatus !== "online";
  const showToast = useToastStore((state) => state.showToast);
  const [emCurso, setEmCurso] = useState<string | null>(null);
  // O estado só vale no render seguinte: dois cliques no mesmo quadro mandavam duas ops.
  const ocupado = useRef(false);

  function desfazer(identityId: string, escrever: () => Promise<unknown>, sucesso: string) {
    if (ocupado.current) return;
    ocupado.current = true;
    setEmCurso(identityId);
    void (async () => {
      try {
        await escrever();
        showToast(sucesso, "success");
        await Promise.all([sincronizarModeracao(community.id), sincronizarMembros(community.id)]);
      } catch (e) {
        showToast(motivoDaRecusa(codigoDoErro(e)), "error");
      } finally {
        ocupado.current = false;
        setEmCurso(null);
      }
    })();
  }

  return {
    emCurso,
    semHost,
    desfazer,
    motivo:
      semHost && podeDesfazer ? (
        <p className="text-meta text-text-secondary">A moderação {dicaSemHost(hostStatus)}.</p>
      ) : null,
  };
}

function Punicao({
  registro,
  detalhe,
  children,
}: {
  registro: BanRecord | TimeoutRecord;
  detalhe: ReactNode;
  children: ReactNode;
}) {
  return (
    <li>
      <SettingsRow action={children}>
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-body text-text-primary" title={registro.label}>
            {registro.label}
          </span>
          {registro.handle !== undefined && (
            <span className="shrink-0 text-meta text-text-tertiary">{registro.handle}</span>
          )}
        </span>
        <span className="block text-meta text-text-tertiary">
          {registro.byLabel !== undefined && <>Por {registro.byLabel} · </>}
          {detalhe}
        </span>
        {registro.reason && (
          <span className="block text-meta wrap-anywhere text-text-secondary">
            Motivo: {registro.reason}
          </span>
        )}
      </SettingsRow>
    </li>
  );
}

/** Acima de uma hora a regressiva em segundos não ajuda ninguém; abaixo, §5.10 pede "12min 30s". */
function QuantoFalta({ until }: { until: number }) {
  const [agora, setAgora] = useState(() => Date.now());
  const falta = until - agora;
  const longe = falta >= 3_600_000;
  useEffect(() => {
    const timer = window.setInterval(() => setAgora(Date.now()), longe ? 30_000 : 1000);
    return () => window.clearInterval(timer);
  }, [longe]);
  return longe ? (
    <>Termina {formatTimeUntil(new Date(until).toISOString(), new Date(agora))}</>
  ) : (
    <span className="tabular-nums">Termina em {formatCountdown(falta)}</span>
  );
}

function Esperando() {
  return (
    <div role="status" aria-label="Carregando" className="flex flex-col gap-2">
      {[0, 1].map((i) => (
        <SettingsRow key={i}>
          <span className="flex flex-col gap-2 py-0.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-56" />
          </span>
        </SettingsRow>
      ))}
    </div>
  );
}
