import { useRef, useState } from "react";
import { Ban, Info, Timer, UserMinus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { TextArea } from "../../components/ui/TextArea";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { TIMEOUT_OPTIONS } from "../../store/moderationStore";
import {
  sincronizarMembros,
  sincronizarModeracao,
} from "../../live/sincronizacao";
import { dicaSemHost, motivoDaRecusa } from "../../live/recusas";
import { membrosDaComunidade, useCommunityStore, selectCommunity } from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import { AcoesComMotivo } from "../channels/Recusa";
import { NomeDeMembro } from "../members/NomeDeMembro";
import { handleDaChave } from "../../lib/handle";
import { useToastStore } from "../../store/toastStore";

export type ModerationKind = "kick" | "ban" | "timeout";

const ACAO: Record<
  ModerationKind,
  { titulo: string; botao: string; icone: LucideIcon; feito: (nome: string) => string }
> = {
  kick: {
    titulo: "Expulsar",
    botao: "Expulsar da comunidade",
    icone: UserMinus,
    feito: (nome) => `Você expulsou ${nome}`,
  },
  ban: {
    titulo: "Banir",
    botao: "Banir da comunidade",
    icone: Ban,
    feito: (nome) => `Você baniu ${nome}`,
  },
  timeout: {
    titulo: "Aplicar timeout em",
    botao: "Aplicar timeout",
    icone: Timer,
    feito: (nome) => `Timeout aplicado em ${nome}`,
  },
};

/** As recusas que falam de uma pessoa; as outras são as de toda escrita (`live/recusas.ts`). */
function motivoNaPessoa(code: string, nome: string, kind: ModerationKind): string {
  // §8.6 — o fim do timeout sai do relógio daqui, e quem o confere é o de quem hospeda.
  if (kind === "timeout" && code === "E_VALIDATION")
    return "O relógio deste computador e o de quem hospeda não batem. Confira a hora nos dois e tente de novo.";
  if (code === "E_HIERARCHY") return `${nome} tem cargo igual ou acima do seu.`;
  if (code === "E_NOT_FOUND") return `${nome} não está mais na comunidade.`;
  return motivoDaRecusa(code);
}

export interface ModerationDialogProps {
  kind: ModerationKind;
  communityId: string;
  targetId: string;
  targetLabel: string;
  byId: string;
  onClose: () => void;
  /** Chamado depois de aplicar — D12 usa para sumir com o alvo da tela. */
  onApplied?: () => void;
}

/**
 * Confirmação de ação de moderação (§11, D12 · §15).
 *
 * Nunca é ação de um clique só, e o texto nomeia a consequência exata em vez
 * de perguntar "tem certeza?". No ban são DUAS notas obrigatórias, não uma: a
 * de honestidade de §10 (3.3) — banir não impede tecnicamente que a pessoa
 * volte com identidade nova — e a de `L-7` (§6.12 do `backend-v2.md`), que a
 * spec do núcleo obriga a UI a dizer **neste** modal: o banimento corta o que
 * viria depois, mas não retira do computador do alvo o que já chegou lá.
 * Sem a segunda, quem modera acha que apagou o histórico da pessoa, o que o
 * produto nunca fez.
 *
 * A escrita é op ⏱ de §15.4 (`mod.*`) e a decisão de hierarquia é DO FOLD —
 * a tela nunca decide quem pode em quem, só traduz a recusa nomeada.
 */
export function ModerationDialog({
  kind,
  communityId,
  targetId,
  targetLabel,
  byId,
  onClose,
  onApplied,
}: ModerationDialogProps) {
  void byId;
  const community = useCommunityStore((state) => selectCommunity(state, communityId));
  // De quando o diálogo abriu: aplicado o banimento, a pessoa sai da lista antes de ele fechar.
  const [jaSaiu] = useState(() => !membrosDaComunidade(communityId).some((m) => m.identityId === targetId));
  const hostStatus = useHostStatus(community);
  const semHost = hostStatus !== "online";
  const [reason, setReason] = useState("");
  const [duration, setDuration] = useState(TIMEOUT_OPTIONS[0].value);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [aplicando, setAplicando] = useState(false);
  // O estado só vale no render seguinte: dois cliques no mesmo quadro aplicavam duas vezes.
  const ocupado = useRef(false);
  const { titulo, botao, icone: Icone, feito } = ACAO[kind];
  const showToast = useToastStore((state) => state.showToast);

  async function apply(): Promise<void> {
    if (ocupado.current) return;
    ocupado.current = true;
    setAplicando(true);
    setRecusa(null);
    const motivo = reason.trim() || undefined;
    try {
      if (kind === "ban") {
        await api.modBan({ communityId, targetKey: targetId, ...(motivo !== undefined ? { reason: motivo } : {}) });
      } else if (kind === "kick") {
        await api.modKick({ communityId, targetKey: targetId, ...(motivo !== undefined ? { reason: motivo } : {}) });
      } else {
        await api.modTimeout({
          communityId,
          targetKey: targetId,
          until: Date.now() + Number(duration) * 60_000,
          ...(motivo !== undefined ? { reason: motivo } : {}),
        });
      }
      showToast(feito(targetLabel), "success");
      // A auditoria, os bans e o roster vêm do núcleo por evento; a reconsulta
      // aqui só antecipa o espelho para a tela que disparou a ação.
      void sincronizarModeracao(communityId);
      void sincronizarMembros(communityId);
      onApplied?.();
      onClose();
    } catch (e) {
      setRecusa(motivoNaPessoa(codigoDoErro(e), targetLabel, kind));
    } finally {
      ocupado.current = false;
      setAplicando(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${titulo} ${targetLabel}?`}
      size="md"
      guardClose={() => !aplicando}
    >
      <div className="flex flex-col gap-4">
        {/* §6.1 L-5 — quem vai sofrer a ação, com o `handle`: duas pessoas podem ter o mesmo
            nome, e banir a errada não se desfaz em silêncio. */}
        <div className="flex items-center gap-3 rounded-xl border border-border-subtle bg-surface-sidebar p-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-feedback-danger/10 text-feedback-danger">
            <Icone size={18} aria-hidden="true" />
          </span>
          {jaSaiu ? (
            <span className="min-w-0 wrap-anywhere text-body-emphasis text-text-primary">
              {targetLabel} <span className="text-meta text-text-tertiary">{handleDaChave(targetId)}</span>
            </span>
          ) : (
            <NomeDeMembro
              communityId={communityId}
              identityId={targetId}
              mostrarHandle
              className="min-w-0 wrap-anywhere text-body-emphasis text-text-primary"
            />
          )}
        </div>
        <p className="text-body text-text-secondary">
          {kind === "ban" &&
            (jaSaiu
              ? `${targetLabel} não entra mais com esta identidade. As mensagens que enviou somem, mas voltam se você revogar o banimento.`
              : `${targetLabel} sai da comunidade e não entra mais com esta identidade. As mensagens que enviou somem, mas voltam se você revogar o banimento. Convites que tiver criado param de valer.`)}
          {kind === "kick" &&
            `${targetLabel} sai da comunidade agora, mas pode voltar com um convite válido. Convites que tiver criado param de valer.`}
          {kind === "timeout" &&
            `${targetLabel} fica sem enviar mensagens nem falar em voz durante o período escolhido.`}
        </p>

        {kind === "timeout" && (
          <Select
            label="Duração"
            value={duration}
            options={TIMEOUT_OPTIONS}
            onChange={setDuration}
          />
        )}

        <TextArea
          label="Motivo (opcional)"
          value={reason}
          onChange={setReason}
          limiteCp={200}
          showCounter
          rows={2}
          hint={
            kind === "timeout"
              ? "Fica registrado no log de auditoria."
              : "Fica registrado no log de auditoria, e a pessoa também vê."
          }
        />

        {kind === "ban" && (
          // Sem título e em duas frases: em 800×600 a segunda nota ficava atrás das ações.
          <div className="flex gap-2 rounded-xl border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            <Info size={16} className="shrink-0 text-accent-readable" aria-hidden="true" />
            <div className="flex min-w-0 flex-col gap-1 wrap-anywhere">
              <p>A pessoa ainda pode voltar com outra identidade e um novo convite.</p>
              {/* L-7 (§6.12) — declaração obrigatória, e obrigatoriamente aqui. */}
              <p>
                O que já chegou ao computador de {targetLabel} continua lá: banir só impede que
                chegue mais.
              </p>
            </div>
          </div>
        )}
      </div>
      {/* U-23 — o botão desligado diz o porquê na tela, e não no `title`, que o teclado e o
          toque não mostram (emenda de 2026-12-11). */}
      <AcoesComMotivo
        className="mt-6"
        recusa={recusa}
        motivo={semHost ? `A moderação ${dicaSemHost(hostStatus)}.` : null}
      >
        <Button variant="secondary" onClick={onClose} disabled={aplicando}>
          Cancelar
        </Button>
        <Button
          variant="danger"
          onClick={() => void apply()}
          loading={aplicando}
          disabled={semHost}
        >
          {botao}
        </Button>
      </AcoesComMotivo>
    </Modal>
  );
}
