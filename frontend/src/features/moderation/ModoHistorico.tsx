import { useEffect, useState } from "react";
import { AlertTriangle, Archive } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { api } from "../../ipc/api";
import { motivoDaRecusa } from "../../live/recusas";
import { sincronizarComunidades } from "../../live/sincronizacao";
import { useToastStore } from "../../store/toastStore";
import type { SelfModeration } from "../../ipc/dto";
import type { Community } from "../../domain/types";
import { AcoesComMotivo } from "../channels/Recusa";
import { diasAte, tituloDoModoHistorico } from "./historico";

/**
 * U-16 / §18.4 passo 5 — a comunidade em **modo histórico somente leitura**.
 *
 * O que esta tela existe para evitar está na própria delta: sem ela, "o app do alvo
 * simplesmente pararia de funcionar naquela comunidade". Antes desta fatia, o banido ficava
 * em `reconnecting` honesto, tentando para sempre um host que passou a recusá-lo, sem nada
 * dizer o que tinha acontecido — e a réplica não saía nunca, porque nada marcava o prazo.
 *
 * O cabeçalho diz as quatro coisas que a delta pede: **o que** aconteceu, **por quem**,
 * **com que motivo** (quando houver) e **por quanto tempo** a cópia local fica, com a opção
 * de apagá-la agora.
 *
 * `by`/`reason` vêm de `query.selfModeration` — a auditoria, não o rail. Uma remoção por
 * `unauthorized` (§14.5: todos os pares recusaram) não tem entrada de auditoria nenhuma, e
 * aí a frase é a que se pode afirmar: acesso encerrado, sem autor conhecido. Inventar um
 * autor seria pior do que omiti-lo.
 */
export interface ModoHistoricoProps {
  community: Community;
}

export function ModoHistorico({ community }: ModoHistoricoProps) {
  const [auditoria, setAuditoria] = useState<SelfModeration | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [apagando, setApagando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const showToast = useToastStore((s) => s.showToast);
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
  // vale para todo mundo, host incluído. §18.5 deixa o log terminal, então a diferença
  // prática entre "encerrada" e "removido" é só o que o cabeçalho diz.
  const encerrada = community.endedAt !== undefined;
  if (reason === undefined && !encerrada) return null;
  // Encerrada é fim de história, não acidente: sem o vermelho e o triângulo de quem foi removido.
  const alerta = reason !== undefined && reason !== "left";
  const Icone = alerta ? AlertTriangle : Archive;

  const dias = diasAte(community.retainUntil, Date.now());
  const porQuem = auditoria?.byLabel;
  const motivo = auditoria?.reason;

  async function apagarAgora(): Promise<void> {
    setApagando(true);
    setRecusa(null);
    try {
      // `community.forget` é main-confirmed (§15.3): o diálogo nativo é a segunda barreira,
      // e o `Modal` aqui é a primeira — apagar a cópia não tem desfazer.
      await api.communityForget(community.id);
      // O núcleo apagou a réplica (manifest, bancos, disco), mas o rail é espelho do
      // renderer: sem resincronizar, a comunidade excluída continuava na lista até o
      // próximo boot — não existe evento de forget no fio.
      await sincronizarComunidades();
      showToast(`A cópia de ${community.name} foi excluída`, "success");
      setConfirmando(false);
    } catch (e) {
      // §15.3 — cancelar o diálogo nativo é desfecho normal, não falha (mesma forma de
      // sincronizacao.ts/Composer).
      const code = (e as { code?: string }).code ?? "E_INTERNAL";
      if (code !== "E_CANCELLED") setRecusa(motivoDaRecusa(code));
    } finally {
      setApagando(false);
    }
  }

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
              O que já chegou continua legível neste computador. Nada novo chega, e nada seu
              é enviado.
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
        {/*
          U-17 pede "opção de removê-la do rail", e B8 registrava que ela não existia. O
          caminho documentado era "sair, depois esquecer" — e o passo 1 é impossível: §18.5
          deixa o log terminal e o estágio 5 do `fold` recusa `member.leave` com
          `E_COMMUNITY_ENDED`. Agora `community.forget` aceita a comunidade encerrada
          direto, e este é o botão.
        */}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setRecusa(null);
            setConfirmando(true);
          }}
        >
          Excluir cópia
        </Button>
      </div>

      {confirmando && (
        <Modal
          open
          onClose={() => setConfirmando(false)}
          title={`Excluir a cópia de ${community.name}?`}
          size="sm"
          guardClose={() => !apagando}
        >
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              As mensagens e os arquivos baixados saem deste computador agora
              {dias !== null && ", sem esperar o prazo"}. Não pode ser desfeito.
            </p>
            <AcoesComMotivo recusa={recusa} className="mt-2">
              <Button variant="secondary" onClick={() => setConfirmando(false)} disabled={apagando} autoFocus>
                Cancelar
              </Button>
              <Button variant="danger" loading={apagando} onClick={() => void apagarAgora()}>
                Excluir cópia
              </Button>
            </AcoesComMotivo>
          </div>
        </Modal>
      )}
    </>
  );
}
