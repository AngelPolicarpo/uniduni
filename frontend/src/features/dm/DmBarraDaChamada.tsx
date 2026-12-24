import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from "lucide-react";

import { Button } from "../../components/ui/Button";
import { StatusBanner, type StatusBannerTone } from "../../components/ui/StatusBanner";
import { cn } from "../../lib/cn";
import { BotaoDaChamada } from "./BotaoDaChamada";
import { DmBotaoDeTela } from "./DmBotaoDeTela";
import { DmVideoPanel } from "./DmVideoPanel";
import {
  acoesDeVideo,
  faixaDeCamera,
  faixaDeChamada,
  faixaDeMicrofone,
  faixaDeTela,
  rotuloDoPainelDeChamada,
} from "./dmRegras";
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
  const { estado, estadoDoPar, falha, mudo, cameraLigada } = chamada;

  if (chamada.conversationId !== conversa.conversationId) return null;
  if (estado !== "chamando" && estado !== "na-chamada") return null;

  const deVideo = acoesDeVideo(conversa.state, estado, falha);
  const situacao = rotuloDoPainelDeChamada(estado, estadoDoPar, falha);
  const deFalha = falha !== null ? faixaDeChamada(estado, falha) : null;
  const deCamera = faixaDeCamera(chamada.erroDeCamera);
  const deMicrofone = faixaDeMicrofone(chamada.erroDeMicrofone);
  const deTela = faixaDeTela(chamada.erroDeTela);

  return (
    <>
      <div
        role="group"
        aria-label="Chamada"
        className="flex shrink-0 items-center gap-1 border-b border-border-subtle bg-surface-sidebar px-4 py-2"
      >
        <p
          role="status"
          className="flex min-w-0 flex-1 items-center gap-2 text-body-emphasis text-text-primary"
        >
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

        {/*
          §9 (2.3.1) / **L-12** — o mudo do próprio microfone: o mesmo interruptor da barra de
          usuário (§8, 1.1). Não há silenciar o outro (isso é moderação, e §31.15 remove a
          moderação inteira) e não há volume por participante.
        */}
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
        {/*
          §17.2 — a câmera na MESMA malha da voz, e a tela de §31.15. Só aparecem com a chamada
          de pé: antes de o par atender não há a que anexar a trilha. Quem decide é
          `acoesDeVideo`.
        */}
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
        §31.15 — o desfecho da chamada é o diagnóstico de §99, sem oferta de relay: o do túnel já
        é automático (§17.3). Dispositivo recusado tem faixa PRÓPRIA (§20.1): junto do
        diagnóstico de rede, mandaria a pessoa procurar defeito na rede.
      */}
      {deFalha && <StatusBanner tone={deFalha.tone}>{deFalha.texto}</StatusBanner>}
      {ensurdecido && (
        <FaixaComSaida
          tone="degraded"
          texto={`Seu áudio está desligado. Você não ouve ${nome}, e ${nome} não ouve você.`}
          acao="Reativar áudio"
          onClick={() => useVoiceStore.getState().toggleDeafen()}
        />
      )}
      {deMicrofone && (
        <FaixaComSaida
          tone={deMicrofone.tone}
          texto={deMicrofone.texto}
          acao="Escolher microfone"
          onClick={() => useUiStore.getState().openAccountSettings("devices")}
        />
      )}
      {deCamera && <StatusBanner tone={deCamera.tone}>{deCamera.texto}</StatusBanner>}
      {deTela && <StatusBanner tone={deTela.tone}>{deTela.texto}</StatusBanner>}

      {/* §17.2/§31.15 — as imagens da chamada. Nunca mais que duas câmeras e uma tela. */}
      <DmVideoPanel peer={conversa.peer} nomeDoPar={nome} />
    </>
  );
}

function FaixaComSaida({
  tone,
  texto,
  acao,
  onClick,
}: {
  tone: StatusBannerTone;
  texto: string;
  acao: string;
  onClick: () => void;
}) {
  return (
    <StatusBanner tone={tone}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-60">{texto}</p>
        <Button size="sm" variant="secondary" onClick={onClick}>
          {acao}
        </Button>
      </div>
    </StatusBanner>
  );
}
