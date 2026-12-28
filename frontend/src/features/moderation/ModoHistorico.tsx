import { useEffect, useState } from "react";
import { AlertTriangle, Archive } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { api } from "../../ipc/api";
import type { SelfModeration } from "../../ipc/dto";
import type { Community } from "../../domain/types";
import { ExcluirCopiaModal } from "./ExcluirCopiaModal";
import { diasAte, tituloDoModoHistorico } from "./historico";

/**
 * U-16 / §18.4 passo 5 — a comunidade em **modo histórico somente leitura**.
 *
 * O que esta tela existe para evitar está na própria delta: sem ela, "o app do alvo
 * simplesmente pararia de funcionar naquela comunidade".
 *
 * O cabeçalho diz as quatro coisas que a delta pede: **o que** aconteceu, **por quem**,
 * **com que motivo** (quando houver) e **por quanto tempo** a cópia local fica, com a opção
 * de apagá-la agora.
 *
 * `by`/`reason` vêm de `query.selfModeration` — a auditoria, não o rail. Quem soube só pelos
 * outros que não faz mais parte (`unauthorized`) não tem entrada de auditoria nenhuma, e aí a
 * frase é a que se pode afirmar: acesso encerrado, sem autor conhecido. Inventar um autor seria
 * pior do que omiti-lo.
 */
export interface ModoHistoricoProps {
  community: Community;
}

export function ModoHistorico({ community }: ModoHistoricoProps) {
  const [auditoria, setAuditoria] = useState<SelfModeration | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const reason = community.removedReason;

  useEffect(() => {
    // `left`, `unauthorized` e "encerrada" não têm o que buscar: nenhum é entrada de
    // auditoria sobre mim.
    if (reason !== "banned" && reason !== "kicked") return;
    let vivo = true;
    void api
      .selfModeration(community.id)
      .then((r) => {
        if (vivo) setAuditoria(r);
      })
      .catch(() => {
        // Sem auditoria a frase perde o autor e o motivo, e continua verdadeira.
      });
    return () => {
      vivo = false;
    };
  }, [community.id, reason]);

  // U-17 — encerrada entra no MESMO modo histórico, e é a única causa que não é sobre mim:
  // vale para todo mundo, inclusive para quem encerrou. Nada mais se escreve nela (§18.5), então
  // a diferença prática entre "encerrada" e "removido" é só o que o cabeçalho diz.
  const encerrada = community.endedAt !== undefined;
  if (reason === undefined && !encerrada) return null;
  // Encerrada é fim de história, não acidente: sem o vermelho e o triângulo de quem foi removido.
  const alerta = reason !== undefined && reason !== "left";
  const Icone = alerta ? AlertTriangle : Archive;

  const dias = diasAte(community.retainUntil, Date.now());
  const porQuem = auditoria?.byLabel;
  const motivo = auditoria?.reason;

  return (
    <>
      <div
        className={cn(
          "flex flex-wrap items-start gap-3 border-b border-border-default px-4 py-3",
          alerta ? "bg-conn-failed/10" : "bg-surface-sidebar",
        )}
      >
        <div className="flex min-w-60 flex-1 items-start gap-3">
          <Icone
            size={20}
            strokeWidth={2}
            className={cn("mt-0.5 shrink-0", alerta ? "text-conn-failed" : "text-text-tertiary")}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="text-body-emphasis text-text-primary">
              {tituloDoModoHistorico(reason, community.name, community.endedAt)}
            </p>
            <p className="mt-0.5 text-meta text-text-secondary">
              {porQuem !== undefined && <>Decisão de {porQuem}. </>}
              {motivo !== undefined && <>Motivo: {motivo}. </>}
              {/* L-7, repetida onde ela importa: o que já está aqui continua aqui, e é só
                  isso que resta — leitura, sem escrita e sem novidade. */}
              O que já chegou continua legível neste computador, mas nada novo chega nem é enviado.
            </p>
            {dias !== null && (
              <p className="mt-1 text-meta text-text-secondary">
                {dias === 0
                  ? "A cópia deste computador será excluída hoje."
                  : `A cópia deste computador será excluída em ${dias} ${dias === 1 ? "dia" : "dias"}.`}
              </p>
            )}
          </div>
        </div>
        {/* U-17 — "opção de removê-la do rail": `community.forget` aceita a encerrada direto. */}
        <Button variant="secondary" size="sm" onClick={() => setConfirmando(true)}>
          Excluir cópia
        </Button>
      </div>

      {confirmando && <ExcluirCopiaModal community={community} dias={dias} onClose={() => setConfirmando(false)} />}
    </>
  );
}
