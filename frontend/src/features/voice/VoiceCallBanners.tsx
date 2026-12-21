import { Mic, PhoneOff, RefreshCw } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { useVoiceStore } from "../../store/voiceStore";
import { useUiStore } from "../../store/uiStore";

/**
 * Os banners da chamada (§9, 2.3 · §11 B7) moram dentro da área de conteúdo,
 * e não colados no cabeçalho: é o mesmo lugar de onde o compartilhamento
 * anuncia "Reorganizando transmissão…" (§9, 2.4). Full-bleed sob o header,
 * eles não alinhavam com nada — a grade e o palco começam recuados — e liam
 * como parte do chrome em vez de estado da chamada.
 */
export function VoiceCallBanners({
  /** Peer que não conecta comigo mas conecta com os outros (§11, B7). */
  unstableName,
}: {
  unstableName: string | null;
}) {
  const stage = useVoiceStore((state) => state.stage);
  const motivoDaFalha = useVoiceStore((state) => state.motivoDaFalha);
  const erroDeCamera = useVoiceStore((state) => state.erroDeCamera);
  // O microfone sumiu e a chamada segue em somente-escuta: aviso, não falha.
  // `degraded` de propósito — `failed` é para o que encerra, e isto não encerra.
  const erroDeMicrofone = useVoiceStore((state) => state.erroDeMicrofone);
  const retryJoin = useVoiceStore((state) => state.retryJoin);
  const openAccountSettings = useUiStore((state) => state.openAccountSettings);

  const encerrada = useVoiceStore((state) => state.terminadaPeloHost);
  if (stage === "failed") {
    return (
      <div className="m-auto flex max-w-md flex-col items-center gap-4 px-4 py-6 text-center">
        <span className="grid size-16 place-items-center rounded-2xl border border-feedback-danger/20 bg-feedback-danger/10 text-feedback-danger">
          <PhoneOff size={28} aria-hidden="true" />
        </span>
        <div role="alert" className="wrap-anywhere">
          <h3 className="text-heading-2">{encerrada ? "Chamada encerrada" : "Falha na conexão"}</h3>
          <p className="mt-2 text-body text-text-secondary">
            {motivoDaFalha ?? "Não foi possível conectar à chamada de voz."}
          </p>
        </div>
        <Button leadingIcon={<RefreshCw size={16} aria-hidden="true" />} onClick={retryJoin}>
          Tentar novamente
        </Button>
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

      {stage === "connected" && unstableName && (
        <StatusBanner tone="degraded" inset>
          Conexão instável com {unstableName}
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
