import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Detalhes } from "../../components/ui/Detalhes";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { SettingsRow, SettingsSection } from "../settings/SettingsLayout";
import { useChegarNaSecao } from "../settings/useChegarNaSecao";
import { HostExitDialog } from "../host/HostExitGuard";
import { medirImpactoAgora, useImpactoDoNucleo, type HostedImpact } from "../host/hostExit";
import { corDeAvatar } from "../../live/adaptadores";
import { selectChannel, useCommunityStore } from "../../store/communityStore";
import { useDmCallStore } from "../../store/dmCallStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";
import { useToastStore } from "../../store/toastStore";
import { esquecerHerancaDaContaNova, guardarHerancaDaContaNova } from "../../store/persistenciaPorConta";
import type { RespostaDeConta } from "../../ipc/bridge";
import {
  TEXTO_MESMO_ENDERECO,
  TEXTO_UMA_CONTA_ABERTA,
  nomeDaConta,
  ponteDeContas,
  useContasDoComputador,
} from "./contasDoComputador";

/** O que a pessoa pediu e ainda espera pelo impacto (ou pela confirmação dele). */
type Pedido = { tipo: "trocar"; id: string } | { tipo: "adicionar" };

/** As recusas do main (§3.6), ditas como a pessoa as entende. */
function motivoDaTroca(code: string, pedido: Pedido): string {
  if (code === "E_BUSY") return "Uma troca de conta já está em andamento.";
  if (code === "E_VALIDATION" && pedido.tipo === "adicionar") {
    return "Termine de criar a conta nova, ou volte dela, antes de adicionar outra.";
  }
  if (code === "E_NOT_FOUND") return "Essa conta não está mais neste computador.";
  return "Não foi possível trocar de conta agora.";
}

/**
 * U-35 (emenda de 2026-12-08) — "Contas neste computador", em 3.1 → Minha conta.
 *
 * Trocar e adicionar fecham a conta aberta (§3.6): antes, o impacto de §18.7 é medido como no
 * fechamento do app (U-06), e o modal aparece quando a conta hospeda alguma comunidade com
 * gente ou com o que replicar. Confirmada a troca, quem age é o main: ele drena o núcleo,
 * abre a outra conta e recarrega este documento — nada daqui sobrevive à troca.
 *
 * Nada de não lidas nem de notificação das contas fechadas: estão offline, e não há dado.
 */
/**
 * A chamada em que ESTA conta está agora, dita como lugar. O impacto de U-35 só conta a
 * chamada da comunidade que hospedo; a de comunidade alheia e a de conversa direta caíam na
 * troca sem pergunta nenhuma (emenda de 2026-12-11).
 */
function chamadaEmCurso(): string | null {
  const voz = useVoiceStore.getState();
  if (voz.channelId !== null) {
    const canal = selectChannel(useCommunityStore.getState(), voz.channelId);
    return canal ? `na chamada de ${canal.name}` : "numa chamada";
  }
  const dm = useDmCallStore.getState();
  if (dm.conversationId !== null && dm.estado !== "fora") return "numa chamada de conversa direta";
  return null;
}

export function ContasNesteComputador({
  irPara = false,
}: {
  /** Aberta por "Trocar de conta": a seção vem à vista, com o foco no que se veio fazer. */
  irPara?: boolean;
}) {
  const lista = useContasDoComputador((s) => s.lista);
  const carregar = useContasDoComputador((s) => s.carregar);
  const ler = useImpactoDoNucleo((s) => s.ler);
  const showToast = useToastStore((s) => s.showToast);
  const [impacto, setImpacto] = useState<{ pedido: Pedido; itens: HostedImpact[]; semMedicao: boolean } | null>(null);
  /** O pedido que está andando: o botão dele gira, e os outros esperam. */
  const [emCurso, setEmCurso] = useState<Pedido | null>(null);
  const [saiDaChamada, setSaiDaChamada] = useState<{ pedido: Pedido; onde: string } | null>(null);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const contas = useRef<HTMLUListElement>(null);
  useChegarNaSecao(contas, irPara && lista !== null);

  const ponte = ponteDeContas();
  if (ponte === null || lista === null) return null;

  async function executar(pedido: Pedido): Promise<void> {
    const contas = ponteDeContas();
    if (contas === null) return;
    let r: RespostaDeConta;
    try {
      if (pedido.tipo === "adicionar") {
        // U-35 — a conta nova herda a escolha do STUN de terceiro desta.
        guardarHerancaDaContaNova({ stunDeTerceiro: useSettingsStore.getState().stunDeTerceiro?.enabled ?? true });
        r = await contas.adicionar();
      } else {
        esquecerHerancaDaContaNova();
        r = await contas.trocar(pedido.id);
      }
    } catch {
      r = { ok: false, code: "E_INTERNAL" };
    }
    // Com `ok`, o main já está recarregando o documento: não há o que fazer aqui.
    if (!r.ok) {
      setEmCurso(null);
      if (pedido.tipo === "adicionar") esquecerHerancaDaContaNova();
      showToast(motivoDaTroca(r.code, pedido), "error");
    }
  }

  async function pedir(pedido: Pedido): Promise<void> {
    if (emCurso !== null) return;
    setEmCurso(pedido);
    const { impacto: itens, medido } = await medirImpactoAgora(ler);
    // Ninguém cai e nada fica para trás, medido: só a minha chamada ainda pede pergunta.
    if (itens.length === 0 && medido) {
      const onde = chamadaEmCurso();
      if (onde !== null) {
        setSaiDaChamada({ pedido, onde });
        return;
      }
      await executar(pedido);
      return;
    }
    setImpacto({ pedido, itens, semMedicao: !medido });
  }

  function desistir(): void {
    setSaiDaChamada(null);
    setImpacto(null);
    setEmCurso(null);
  }

  return (
    <SettingsSection
      title="Contas neste computador"
      description="Cada conta tem a própria identidade e as próprias comunidades. Só uma fica aberta por vez, e as outras ficam offline."
    >
      <ul ref={contas} className="flex flex-col gap-2" aria-label="Contas neste computador">
        {lista.map((c) => (
          <li key={c.id}>
            <SettingsRow
              action={
                c.ativa ? (
                  <span className="text-meta text-text-tertiary">Aberta</span>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={emCurso !== null}
                    loading={emCurso?.tipo === "trocar" && emCurso.id === c.id}
                    onClick={() => void pedir({ tipo: "trocar", id: c.id })}
                    aria-label={`Trocar para ${nomeDaConta(c)}`}
                  >
                    Trocar
                  </Button>
                )
              }
            >
              <div className="flex items-center gap-3">
                <Avatar name={nomeDaConta(c)} color={corDeAvatar(c.resumo?.avatarColor)} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-body-emphasis text-text-primary">{nomeDaConta(c)}</p>
                  {c.resumo !== null && (
                    <p className="truncate font-mono text-meta text-text-secondary">
                      {/* O handle do núcleo já vem com "@" (`app/src/main/contas.ts:312`). */}
                      {c.resumo.handle.replace(/^@?/, "@")}
                    </p>
                  )}
                </div>
              </div>
            </SettingsRow>
          </li>
        ))}
      </ul>
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        disabled={emCurso !== null}
        loading={emCurso?.tipo === "adicionar"}
        leadingIcon={<Plus size={16} strokeWidth={2} />}
        onClick={() => void pedir({ tipo: "adicionar" })}
      >
        Adicionar conta
      </Button>
      <Detalhes resumo="O que acontece com as contas fechadas">
        <p>{TEXTO_UMA_CONTA_ABERTA}</p>
        <p>{TEXTO_MESMO_ENDERECO}</p>
      </Detalhes>

      {saiDaChamada !== null && (
        <Modal
          open
          onClose={desistir}
          title="Trocar de conta sai da chamada"
          size="sm"
        >
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              Você está {saiDaChamada.onde}. A outra conta abre fora dela, e esta sai da chamada
              agora.
            </p>
            <AcoesDoModal className="mt-2">
              <Button variant="secondary" onClick={desistir}>
                Cancelar
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const pedido = saiDaChamada.pedido;
                  setSaiDaChamada(null);
                  void executar(pedido);
                }}
              >
                {saiDaChamada.pedido.tipo === "adicionar" ? "Sair e adicionar conta" : "Sair e trocar"}
              </Button>
            </AcoesDoModal>
          </div>
        </Modal>
      )}

      {impacto !== null && (
        <HostExitDialog
          acao="trocar"
          impact={impacto.itens}
          semMedicao={impacto.semMedicao}
          onClose={desistir}
          onConfirm={() => {
            const pedido = impacto.pedido;
            setImpacto(null);
            void executar(pedido);
          }}
        />
      )}
    </SettingsSection>
  );
}
