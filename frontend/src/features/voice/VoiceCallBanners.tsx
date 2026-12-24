import { DoorClosed, Mic, PhoneOff, RefreshCw } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { useVoiceStore, type SemChamada } from "../../store/voiceStore";
import { useUiStore } from "../../store/uiStore";

/** §11 B7 — recusa não é queda, e o título é a primeira coisa que diz qual das duas foi. */
const TITULO: Record<SemChamada["por"], string> = {
  recusa: "Não foi possível entrar na chamada",
  falha: "Falha na conexão",
  encerramento: "Chamada encerrada",
};

/** "Bia", "Bia e Caio", "Bia, Caio e mais 3 pessoas": o banner diz quem sem virar uma lista. */
function listarPessoas(nomes: string[]): string {
  const outras = nomes.length - 2;
  const itens =
    outras > 0
      ? [...nomes.slice(0, 2), outras === 1 ? "mais 1 pessoa" : `mais ${outras} pessoas`]
      : nomes;
  return new Intl.ListFormat("pt-BR").format(itens);
}

/**
 * Os banners da chamada (§9, 2.3 · §11 B7) moram dentro da área de conteúdo,
 * e não colados no cabeçalho: é o mesmo lugar de onde o compartilhamento
 * anuncia "Reorganizando transmissão…" (§9, 2.4). Full-bleed sob o header,
 * eles não alinhavam com nada — a grade e o palco começam recuados — e liam
 * como parte do chrome em vez de estado da chamada.
 */
export function VoiceCallBanners({
  /** Quem está na chamada e não tem conexão comigo (§11, B7): nem me ouve, nem eu ouço. */
  semConexao,
  /** Quem está com a conexão oscilando. */
  instaveis,
}: {
  semConexao: string[];
  instaveis: string[];
}) {
  const stage = useVoiceStore((state) => state.stage);
  const motivoDaFalha = useVoiceStore((state) => state.motivoDaFalha);
  const erroDeCamera = useVoiceStore((state) => state.erroDeCamera);
  // O microfone sumiu e a chamada segue em somente-escuta: aviso, não falha.
  // `degraded` de propósito — `failed` é para o que encerra, e isto não encerra.
  const erroDeMicrofone = useVoiceStore((state) => state.erroDeMicrofone);
  const retryJoin = useVoiceStore((state) => state.retryJoin);
  const openAccountSettings = useUiStore((state) => state.openAccountSettings);

  const semChamada = useVoiceStore((state) => state.semChamada);
  const leave = useVoiceStore((state) => state.leave);
  if (stage === "failed") {
    // Sem `semChamada`, a sala existe e o que falhou foi a conexão com as pessoas dela.
    const por = semChamada?.por ?? "falha";
    const Icone = por === "recusa" ? DoorClosed : PhoneOff;
    return (
      <div className="m-auto flex max-w-md flex-col items-center gap-4 px-4 py-6 text-center">
        <span
          className={cn(
            "grid size-16 place-items-center rounded-2xl border",
            // O vermelho é do que quebrou: ser recusado e a chamada acabar não são defeito.
            por === "falha"
              ? "border-feedback-danger/20 bg-feedback-danger/10 text-feedback-danger"
              : "border-border-default bg-surface-elevated text-text-secondary",
          )}
        >
          <Icone size={28} aria-hidden="true" />
        </span>
        <div role="alert" className="wrap-anywhere">
          <h3 className="text-heading-2">{TITULO[por]}</h3>
          <p className="mt-2 text-body text-text-secondary">
            {motivoDaFalha ?? "Não foi possível conectar à chamada de voz."}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          {(semChamada === null || semChamada.adiantaTentar) && (
            <Button leadingIcon={<RefreshCw size={16} aria-hidden="true" />} onClick={retryJoin}>
              Tentar novamente
            </Button>
          )}
          {/* Sem chamada não há barra de controles, e era nela que morava o jeito de sair daqui. */}
          {semChamada !== null && (
            <Button variant="secondary" onClick={leave}>
              Fechar
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {/*
        §17.2 / `RT-10` — a câmera que o sistema negou tem motivo, e ele
        muda o que fazer: autorizar, escolher outra, ou fechar o outro aplicativo. Uma
        frase genérica mandaria procurar defeito no lugar errado.
      */}
      {erroDeCamera !== null && (
        <StatusBanner tone="failed" inset>
          {erroDeCamera}
        </StatusBanner>
      )}

      {erroDeMicrofone !== null && (
        <StatusBanner tone="degraded" inset>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-[1_1_12rem]">
              <strong className="block text-body-emphasis">{erroDeMicrofone}</strong>
              Troque de microfone para voltar a falar.
            </div>
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<Mic size={14} aria-hidden="true" />}
              onClick={() => openAccountSettings("devices")}
            >
              Escolher microfone
            </Button>
          </div>
        </StatusBanner>
      )}

      {stage === "connected" && semConexao.length > 0 && (
        <StatusBanner tone="failed" inset>
          Sem conexão com {listarPessoas(semConexao)}. Vocês não se ouvem nesta chamada.
        </StatusBanner>
      )}

      {stage === "connected" && instaveis.length > 0 && (
        <StatusBanner tone="degraded" inset>
          Conexão instável com {listarPessoas(instaveis)}
        </StatusBanner>
      )}

      {/*
        Mesmo lugar e mesma linguagem dos outros dois estados da chamada. Solto como
        parágrafo, "Conectando…" era o único que não se parecia com um estado: sem
        ponto de cor, sem fundo, sem o movimento que §5.4 pede de transitório — lia
        como legenda perdida acima da grade, e não como a chamada dizendo em que pé
        está. `reconnecting` é o tom de "transitório e ativo", que é exatamente isto.
      */}
      {stage === "connecting" && (
        <StatusBanner tone="reconnecting" inset>
          Conectando…
        </StatusBanner>
      )}

      {/*
        §17.4 (emenda de 2026-12-01, B48) — o host perdeu a sessão desta chamada (caiu, ou
        reiniciou). A chamada espera e volta sozinha quando o host voltar; quem não quiser
        esperar sai pelo botão de sempre. Sem prazo na frase: ninguém mediu quanto um host
        leva para voltar, e a espera dura o que a pessoa quiser.
      */}
      {stage === "reconnecting" && (
        <StatusBanner tone="reconnecting" inset>
          <strong className="block text-body-emphasis">Reconectando à chamada…</strong>
          A conexão com quem hospeda caiu. A chamada volta automaticamente quando a conexão for restabelecida.
        </StatusBanner>
      )}
    </>
  );
}
