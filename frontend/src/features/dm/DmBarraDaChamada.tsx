import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from "lucide-react";

import { Button } from "../../components/ui/Button";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { cn } from "../../lib/cn";
import { BotaoDaChamada } from "./BotaoDaChamada";
import { DmBotaoDeTela } from "./DmBotaoDeTela";
import { DmVideoPanel } from "./DmVideoPanel";
import { acoesDeVideo, rotuloDoPainelDeChamada } from "./dmRegras";
import { definirMudo, desligar, desligarCamera, ligarCamera } from "../../live/dmVoz";
import { useDmCallStore } from "../../store/dmCallStore";
import { useUiStore } from "../../store/uiStore";
import { useVoiceStore } from "../../store/voiceStore";
import type { DmConversationItem } from "../../ipc/dto";

/**
 * §31.15 / U-33 — a chamada dentro da conversa: em que pé ela está e o que dá para fazer,
 * juntos, logo abaixo do cabeçalho.
 *
 * A chamada que CHEGA não passa por aqui: ela tem o cartão próprio (`DmChamadaRecebida`).
 */
export function DmBarraDaChamada({ conversa, nome }: { conversa: DmConversationItem; nome: string }) {
  const chamada = useDmCallStore();
  // O áudio desligado na barra de usuário vale aqui, e pode ter ficado assim de outro dia.
  const ensurdecido = useVoiceStore((s) => s.selfDeafened);
  const { estado, estadoDoPar, falha, mudo, parMudo, cameraLigada } = chamada;

  if (chamada.conversationId !== conversa.conversationId) return null;
  if (estado !== "chamando" && estado !== "na-chamada") return null;

  const deVideo = acoesDeVideo(conversa.state, estado, falha);
  const situacao = rotuloDoPainelDeChamada(estado, estadoDoPar, falha);

  return (
    <>
      <div
        role="group"
        aria-label="Chamada"
        className="flex shrink-0 items-center gap-1 border-b border-border-subtle bg-surface-sidebar px-4 py-2"
      >
        <p role="status" className="flex min-w-0 items-center gap-2 text-body-emphasis text-text-primary">
          <Phone
            size={16}
            strokeWidth={2}
            aria-hidden="true"
            className={cn(
              "shrink-0",
              falha !== null
                ? "text-conn-failed"
                : situacao === "Em chamada"
                  ? "text-conn-ok"
                  : "text-conn-reconnecting motion-safe:animate-conn-pulse",
            )}
          />
          <span className="truncate">{situacao}</span>
        </p>
        {/* Fora do `status`: quem fala com a tecla abre e fecha o microfone a toda hora, e o leitor de tela anunciaria cada vez. */}
        <div className="ml-2 min-w-0 flex-1">
          {parMudo && situacao === "Em chamada" && (
            <p className="flex min-w-0 items-center gap-1 text-meta text-text-secondary">
              <MicOff size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />
              <span className="truncate">Microfone de {nome} desligado</span>
            </p>
          )}
        </div>

        {/* O mesmo interruptor da barra de usuário (§8, 1.1). */}
        <BotaoDaChamada
          rotulo={mudo ? "Ativar microfone" : "Silenciar microfone"}
          ligado={mudo}
          alerta={mudo}
          onClick={() => definirMudo(!mudo)}
        >
          {mudo ? (
            <MicOff size={20} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Mic size={20} strokeWidth={2} aria-hidden="true" />
          )}
        </BotaoDaChamada>
        {deVideo.includes("camera") && (
          <BotaoDaChamada
            rotulo={cameraLigada ? "Desligar câmera" : "Ligar câmera"}
            ligado={cameraLigada}
            onClick={() => void (cameraLigada ? desligarCamera() : ligarCamera())}
          >
            {cameraLigada ? (
              <Video size={20} strokeWidth={2} aria-hidden="true" />
            ) : (
              <VideoOff size={20} strokeWidth={2} aria-hidden="true" />
            )}
          </BotaoDaChamada>
        )}
        {deVideo.includes("tela") && <DmBotaoDeTela />}
        <Button
          variant="danger"
          onClick={() => void desligar()}
          leadingIcon={<PhoneOff size={16} strokeWidth={2} aria-hidden="true" />}
          className="ml-1 shrink-0"
        >
          Desligar
        </Button>
      </div>

      {/*
        Uma faixa para cada coisa (§20.1). Misturar a câmera que o sistema negou com a rede que não passa
        mandaria a pessoa procurar o defeito no lugar errado.
      */}
      {falha !== null && <StatusBanner tone="failed">{falha}</StatusBanner>}
      {ensurdecido && (
        <FaixaComSaida
          texto={`Seu áudio está desligado. Você não ouve ${nome}, e ${nome} não ouve você.`}
          acao="Reativar áudio"
          onClick={() => useVoiceStore.getState().toggleDeafen()}
        />
      )}
      {chamada.erroDeMicrofone !== null && (
        <FaixaComSaida
          texto={`${chamada.erroDeMicrofone} Troque de microfone para voltar a falar.`}
          acao="Escolher microfone"
          onClick={() => useUiStore.getState().openAccountSettings("devices")}
        />
      )}
      {chamada.erroDeCamera !== null && <StatusBanner tone="degraded">{chamada.erroDeCamera}</StatusBanner>}
      {chamada.erroDeTela !== null && <StatusBanner tone="degraded">{chamada.erroDeTela}</StatusBanner>}

      <DmVideoPanel peer={conversa.peer} nomeDoPar={nome} />
    </>
  );
}

function FaixaComSaida({ texto, acao, onClick }: { texto: string; acao: string; onClick: () => void }) {
  return (
    <StatusBanner tone="degraded">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-60">{texto}</p>
        <Button size="sm" variant="secondary" onClick={onClick}>
          {acao}
        </Button>
      </div>
    </StatusBanner>
  );
}
