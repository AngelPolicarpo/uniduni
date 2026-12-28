import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, VideoOff } from "lucide-react";

import { Avatar } from "../../components/ui/Avatar";
import { cn } from "../../lib/cn";
import { cameraLocal, cameraRecebida } from "../../live/cameraStreams";
import { telaDoApresentador, telaRecebida } from "../../live/telaStreams";
import { aparenciaDoPar, corDoPar, nomeComHandle, palcoDeVideo } from "./dmRegras";
import { useEscapeExitsFullscreen, useSomDoVideo } from "../voice/screenShareHooks";
import { useDmCallStore } from "../../store/dmCallStore";
import { useIdentityStore } from "../../store/identityStore";
import { useVoiceStore } from "../../store/voiceStore";
import type { DmPeerRef } from "../../ipc/dto";
import type { AvatarColor } from "../../domain/types";

/**
 * §17.2 / §31.15 — as imagens de uma chamada de dois: nunca mais que duas câmeras e uma tela.
 *
 * Quando há tela, ela ocupa o palco e as câmeras viram miniaturas.
 *
 * O `MediaStream` mora fora do React (`live/cameraStreams`, `live/telaStreams`): reatribuir `srcObject` a
 * cada render pisca a imagem, e um `useState` o perderia na remontagem. O que atravessa o store é
 * `videoSeq`, a ordem de ir buscá-lo de novo.
 */
export interface DmVideoPanelProps {
  peer: DmPeerRef;
  /** O nome exibido do par — o do contato, quando eu dei um (emenda de 2026-09-13). */
  nomeDoPar?: string;
  className?: string;
}

export function DmVideoPanel({ peer, nomeDoPar, className }: DmVideoPanelProps) {
  const nome = nomeDoPar ?? peer.displayName;
  const cameraLigada = useDmCallStore((s) => s.cameraLigada);
  const parComCamera = useDmCallStore((s) => s.parComCamera);
  const telaLigada = useDmCallStore((s) => s.telaLigada);
  const parComTela = useDmCallStore((s) => s.parComTela);
  const videoSeq = useDmCallStore((s) => s.videoSeq);
  const meuPerfil = useIdentityStore((s) => s.identity);
  const minhaCor = meuPerfil?.avatarColor;
  const [cheia, setCheia] = useState(false);
  // A mesma saída do palco da comunidade: sem ela, sair da tela cheia dependia de achar
  // o botão, e `Esc` é o que o resto do sistema usa.
  useEscapeExitsFullscreen(cheia, () => setCheia(false));

  // A transmissão acabou com a tela cheia aberta: sem isto o `cheia` ficava ligado e a
  // PRÓXIMA tela compartilhada abriria em tela cheia sozinha, sem ninguém ter pedido.
  const temTela = telaLigada || parComTela;
  useEffect(() => {
    if (!temTela) setCheia(false);
  }, [temTela]);

  // Sem imagem de lado nenhum o painel não existe: uma chamada só de voz não precisa de
  // caixas pretas ocupando a conversa que a pessoa abriu para ler.
  if (!cameraLigada && !parComCamera && !telaLigada && !parComTela) return null;

  const palco = palcoDeVideo({ telaLigada, parComTela });

  const rotuloDaTela =
    palco.tela === "par" ? `Tela de ${nome}` : "Sua tela";

  return (
    <div
      className={cn(
        "flex shrink-0 flex-col gap-2 border-b border-border-subtle p-2",
        /*
          Altura fixa **só com a tela no palco**, que é o caso quebrado. Sem ela, a caixa
          da tela era dimensionada pela proporção 16:9 sobre a largura do conteúdo: numa
          janela de 1128px ela sozinha pedia ~630px de altura e, com as miniaturas, o
          painel passava de 800px. Como ele é `shrink-0` e a lista de mensagens é
          `flex-1 min-h-0`, quem cedia era a lista — a conversa que a pessoa abriu para
          ler encolhia a zero atrás do vídeo. Para ver grande existe a tela cheia abaixo.

          `h-` e não `max-h-`: o palco é `flex-1` e a caixa dele não tem altura intrínseca
          (a imagem é `object-contain` dentro dela), então sem altura declarada no
          contêiner o `flex-1` não teria o que preencher.

          Só com câmeras o painel continua como era — duas caixas 16:9 lado a lado, ~330px
          numa janela de 1128px de conteúdo. Aquilo não estava quebrado.
        */
        palco.tela !== null && "h-[45vh]",
        className,
      )}
    >
      {palco.tela !== null && (
        // Em tela cheia é o mesmo `<video>`, noutro lugar: um segundo tocaria o som duas vezes.
        <div className={cn("flex min-h-0", cheia ? "app-no-drag fixed inset-0 z-50 bg-surface-app p-4" : "relative flex-1")}>
          <DmVideoTile
            rotulo={rotuloDaTela}
            tipo="tela"
            ativo
            avatarColor={peer.avatarColor}
            aparencia={aparenciaDoPar(peer)}
            nome={nome}
            obterStream={palco.tela === "par" ? () => telaRecebida(peer.key) : telaDoApresentador}
            seq={videoSeq}
            comSom={palco.comSom}
            // A tela vai INTEIRA: `object-contain`. Recortar para preencher esconderia
            // justamente as bordas, que é onde moram menus e barras de ferramentas.
            inteira
            tamanho="preencher"
            cheia={cheia}
            aoExpandir={() => setCheia((v) => !v)}
          />
        </div>
      )}

      {/*
        Com a tela no palco as câmeras são miniatura — tira à esquerda, altura fixa e
        largura derivada da proporção. Sem ela, são o conteúdo e dividem o painel.

        Eram `grid-cols-4` com dois filhos: as duas caixas ficavam no quarto esquerdo e
        metade da fileira sobrava vazia à direita.
      */}
      <div
        className={cn(
          "shrink-0 gap-2",
          palco.tela !== null ? "flex h-20" : "grid grid-cols-2",
        )}
      >
        <DmVideoTile
          rotulo="Você"
          ativo={cameraLigada}
          avatarColor={minhaCor ?? peer.avatarColor}
          aparencia={{ rgb: meuPerfil?.avatarRgb, imageId: meuPerfil?.avatarImageId }}
          nome="Você"
          // A própria imagem vai espelhada e MUDA: espelhar é o que faz o gesto bater com o que
          // a pessoa vê, e o áudio do próprio microfone voltando seria eco.
          espelhada
          obterStream={cameraLocal}
          seq={videoSeq}
          tamanho={palco.tela !== null ? "miniatura" : "proporcao"}
        />
        <DmVideoTile
          rotulo={nomeComHandle({ displayName: nome, handle: peer.handle })}
          ativo={parComCamera}
          avatarColor={peer.avatarColor}
          aparencia={aparenciaDoPar(peer)}
          nome={nome}
          obterStream={() => cameraRecebida(peer.key)}
          seq={videoSeq}
          tamanho={palco.tela !== null ? "miniatura" : "proporcao"}
        />
      </div>
    </div>
  );
}

interface DmVideoTileProps {
  rotulo: string;
  nome: string;
  ativo: boolean;
  /**
   * O que a caixa mostra. Só existe para o rótulo acessível: com `"camera"` fixo, a
   * caixa da tela se anunciava como "Câmera de Tela de Bruno".
   */
  tipo?: "camera" | "tela";
  /**
   * Como a caixa é dimensionada: pela proporção 16:9 sobre a largura (`proporcao`), pelo
   * espaço que recebe (`preencher`) ou pela altura da tira, com a largura saindo da
   * proporção (`miniatura`).
   */
  tamanho?: "proporcao" | "preencher" | "miniatura";
  /** Está em tela cheia — o botão passa a reduzir. */
  cheia?: boolean;
  /** Quando presente, a caixa oferece expandir/reduzir (duplo clique e botão). */
  aoExpandir?: () => void;
  avatarColor: number | AvatarColor;
  /** §6.4.2 (emenda de 2026-12-08) — cor livre e foto, na forma de `<Avatar>`. */
  aparencia?: { rgb?: string; imageId?: string };
  espelhada?: boolean;
  /** Tela vai inteira (`contain`); câmera preenche (`cover`). */
  inteira?: boolean;
  /** O `<video>` toca o som que vier junto. Só a tela da outra pessoa: a câmera não leva som, e a voz toca à parte. */
  comSom?: boolean;
  obterStream: () => MediaStream | null;
  seq: number;
}

function DmVideoTile({
  rotulo,
  nome,
  ativo,
  tipo = "camera",
  tamanho = "proporcao",
  cheia = false,
  aoExpandir,
  avatarColor,
  aparencia,
  espelhada = false,
  inteira = false,
  comSom = false,
  obterStream,
  seq,
}: DmVideoTileProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const mudo = useVoiceStore((s) => s.selfDeafened) || !comSom;
  useSomDoVideo(ref, { mudo, montado: ativo });

  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    if (!ativo) {
      // Soltar o `srcObject` é o que de fato para a decodificação; esconder por CSS
      // continuaria pintando quadro a quadro para ninguém.
      el.srcObject = null;
      return;
    }
    const stream = obterStream();
    if (stream === null) return;
    // Reatribuir o MESMO stream reinicia a decodificação e pisca a imagem.
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => undefined);
    // `obterStream` é recriada a cada render e não entra nas dependências de propósito: o
    // que diz "há stream novo" é `seq`, e incluí-la faria o efeito rodar a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ativo, seq]);

  // Desmontar solta o stream, em efeito próprio: juntá-lo ao de cima faria a limpeza rodar a
  // cada troca de dependência, e um `srcObject` que vai a `null` e volta pisca a imagem.
  useEffect(() => {
    const el = ref.current;
    return () => {
      if (el !== null) el.srcObject = null;
    };
  }, []);

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-md bg-surface-app",
        tamanho === "preencher"
          ? "size-full min-h-0"
          : tamanho === "miniatura"
            ? "aspect-video h-full shrink-0"
            : "aspect-video",
      )}
      onDoubleClick={aoExpandir}
    >
      {ativo ? (
        <video
          ref={ref}
          autoPlay
          playsInline
          muted={mudo}
          className={cn(
            "size-full",
            inteira ? "object-contain" : "object-cover",
            espelhada && "-scale-x-100",
          )}
          // `rotulo` já diz de quem e do quê ("Tela de Bruno", "Você"): prefixar "Câmera
          // de" fazia a caixa da tela se anunciar como "Câmera de Tela de Bruno".
          aria-label={tipo === "tela" ? rotulo : `Câmera de ${rotulo}`}
        />
      ) : (
        <div className="grid size-full place-items-center gap-1">
          <Avatar
            name={nome}
            color={typeof avatarColor === "number" ? corDoPar(avatarColor) : avatarColor}
            {...aparencia}
            size="md"
          />
          <span className="flex items-center gap-1 text-meta text-text-tertiary">
            <VideoOff size={12} strokeWidth={2} aria-hidden="true" />
            Câmera desligada
          </span>
        </div>
      )}
      <span className="absolute bottom-1 left-1 max-w-[90%] truncate rounded-sm bg-surface-app/80 px-1 text-meta text-text-secondary">
        {rotulo}
      </span>

      {/* O duplo clique acima é de ponteiro; §19.4 exige o caminho equivalente. */}
      {aoExpandir && (
        <button
          type="button"
          onClick={aoExpandir}
          aria-label={cheia ? "Reduzir" : "Ver em tela cheia"}
          className={cn(
            "absolute top-1 right-1 grid size-8 place-items-center rounded-md",
            "bg-surface-app/80 text-text-secondary",
            "transition-colors duration-(--duration-fast) ease-out",
            "hover:bg-surface-elevated hover:text-text-primary",
          )}
        >
          {cheia ? (
            <Minimize2 size={16} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Maximize2 size={16} strokeWidth={2} aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}
