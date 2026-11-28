import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { StatusBanner } from "../ui/StatusBanner";
import { LeaveVoiceConfirm } from "../../features/voice/LeaveVoiceConfirm";
import { useLeaveVoiceGuard } from "../../features/voice/leaveGuard";
import { useDmCallStore } from "../../store/dmCallStore";
import { useVoiceStore } from "../../store/voiceStore";
import {
  alternarMicrofoneNaFalha,
  chamadaNaFalha,
  desligarConversaNaFalha,
  oQueContinua,
} from "./chamadaNaFalha";

/**
 * Limite de erro da árvore de telas — `frontend.md` §12, "Falhas do próprio app"
 * (emenda de 2026-11-28, B80).
 *
 * Sem ele, uma exceção durante o render desmonta a árvore INTEIRA e a janela fica preta —
 * sem mensagem, sem controles, sem nada que diga o que houve. Foi exatamente assim que a
 * 1.0.0 se apresentou a quem instalou sem identidade: um `undefined` chegando ao `Avatar`
 * derrubava o produto todo, e o defeito só apareceu depois de reproduzir a build empacotada
 * com o log do Chromium ligado.
 *
 * Ele mora ABAIXO da `TitleBar`, de propósito: a janela é `frameless` e quem fecha, minimiza
 * e arrasta é a barra do produto. Um limite que a envolvesse trocaria a tela preta por uma
 * janela que também não dá para fechar.
 *
 * O botão primeiro é "Tentar novamente", não "recarregar": recarregar a janela é, por §15.2,
 * a operação mais cara do produto — derruba as conexões P2P e paga a barreira de §18.7 — e
 * a tela diz isso ao lado do botão, porque §15.2 proíbe oferecê-la como se fosse barata. Um
 * render que falhou por estado transitório volta sem nada disso: `iniciarSincronizacao` tem
 * guarda, e remontar o `Sincronizador` não refaz a sessão com o núcleo.
 */
interface Estado {
  erro: Error | null;
}

export class LimiteDeErro extends Component<{ children: ReactNode }, Estado> {
  override state: Estado = { erro: null };

  static getDerivedStateFromError(erro: Error): Estado {
    return { erro };
  }

  override componentDidCatch(erro: Error, info: ErrorInfo): void {
    // Vai para o console do renderer, que é onde `ELECTRON_ENABLE_LOGGING=1` o captura.
    console.error("[tela] render falhou:", erro, info.componentStack);
  }

  override render(): ReactNode {
    const { erro } = this.state;
    if (erro === null) return this.props.children;

    return (
      <div className="flex h-full items-center justify-center overflow-y-auto bg-surface-app p-6">
        <div className="max-w-md text-center">
          {/* `text-heading-1`, e não o `text-h2` que estava aqui: `h2` não é
              nome de token nenhum de §5.5, então a classe não chegava ao CSS
              gerado e o título desta tela saía em 14px de corpo — do mesmo
              tamanho do parágrafo abaixo dele. §5.5 dá heading-1 a "título de
              tela cheia", que é o que esta é. */}
          <h1 className="text-heading-1 text-text-primary">Esta tela quebrou</h1>
          <p className="mt-2 text-body text-text-secondary">
            O erro está abaixo. Nada foi perdido: o que já estava no disco continua lá.
          </p>
          <p className="mt-3 rounded-md border border-border-default bg-surface-sidebar p-3 text-left text-meta font-mono text-text-tertiary">
            {erro.message || String(erro)}
          </p>
          <SemCascata>
            <ChamadaQueContinua />
          </SemCascata>
          <div className="mt-5 flex justify-center gap-3">
            <Button onClick={() => this.setState({ erro: null })}>Tentar novamente</Button>
            <Button variant="secondary" onClick={() => window.location.reload()}>
              Recarregar a janela
            </Button>
          </div>
          <p className="mt-2 text-meta text-text-tertiary">
            Recarregar reconecta tudo do zero e encerra chamadas em andamento.
          </p>
        </div>
      </div>
    );
  }
}

/**
 * A chamada que a falha deixou sem controles (`chamadaNaFalha.ts`). A malha, a captura e o
 * áudio não estão na árvore que caiu, então a chamada segue — e quem está nela precisa de
 * mudo e de saída sem depender de "Tentar novamente" dar certo.
 */
function ChamadaQueContinua() {
  const voz = useVoiceStore((s) => s);
  const dm = useDmCallStore((s) => s);
  const guard = useLeaveVoiceGuard();
  const chamada = chamadaNaFalha(voz, dm);
  if (chamada === null) return null;

  return (
    <div className="mt-4 flex flex-col gap-3 text-left">
      <StatusBanner tone="degraded" inset>
        Você continua na chamada — {oQueContinua(chamada).join(", ")}. Os controles dela estavam
        nesta tela.
      </StatusBanner>
      <div className="flex justify-center gap-3">
        <Button variant="secondary" size="sm" onClick={() => alternarMicrofoneNaFalha(chamada)}>
          {chamada.mudo ? "Ativar microfone" : "Silenciar microfone"}
        </Button>
        <Button
          variant="danger"
          size="sm"
          onClick={() =>
            chamada.origem === "conversa" ? desligarConversaNaFalha() : guard.requestLeave()
          }
        >
          Sair da chamada
        </Button>
      </div>
      <LeaveVoiceConfirm guard={guard} />
    </div>
  );
}

/**
 * Um erro dentro da própria tela de falha subiria para um limite que não existe e
 * desmontaria a raiz — a janela preta de volta. O que é extra nesta tela não pode custar
 * a tela inteira: falhou, some.
 */
class SemCascata extends Component<{ children: ReactNode }, { falhou: boolean }> {
  override state = { falhou: false };

  static getDerivedStateFromError(): { falhou: boolean } {
    return { falhou: true };
  }

  override componentDidCatch(erro: Error): void {
    console.error("[tela] a parte da chamada na tela de falha também falhou:", erro);
  }

  override render(): ReactNode {
    return this.state.falhou ? null : this.props.children;
  }
}
