import { Monogram } from "./Monogram";
import { cn } from "../../lib/cn";
import {
  AVATAR_BG_CLASS,
  PRESENCE_BG_CLASS,
  PRESENCE_LABEL,
} from "../../lib/avatar";
import type { AvatarColor, PresenceStatus } from "../../domain/types";
import { tintaSobre } from "../../lib/cor";
import { useAvatarImage } from "../../store/avatarStore";

/**
 * §6 — P (24px) / M (32px) / G (80px, perfil), mais o degrau `xs` de 20px
 * que §9 (2.3.1) pede nominalmente para a stack de participantes da barra de
 * chamada recolhida. É o único uso dele: a barra tem 56px de altura e não
 * comporta o degrau P sem espremer as duas linhas.
 */
export type AvatarSize = "xs" | "sm" | "md" | "lg";

const SIZE_CLASS: Record<AvatarSize, string> = {
  xs: "size-5 text-[9px]",
  sm: "size-6 text-[10px]",
  md: "size-8 text-meta",
  lg: "size-20 text-heading-1",
};

/**
 * As formas de §5.4 (emenda de 2026-12-10) são pintadas na cor do anel (`border-color:
 * inherit`), não recortadas: o anel continua inteiro e a mordida da lua tem a cor da
 * superfície em volta, em qualquer `presenceRingClass`. Um círculo é uma caixa de tamanho
 * zero com borda; uma barra, uma caixa de altura zero com borda em cima.
 */
const LUA_POR_TAMANHO: Partial<Record<AvatarSize, string>> = {
  sm: "-top-[0.5px] -left-[0.5px] border-[1.5px]",
  md: "-top-[0.5px] -left-[0.5px] border-[2px]",
  lg: "-top-[0.5px] -left-[0.5px] border-[6px]",
};
const BARRA_POR_TAMANHO: Partial<Record<AvatarSize, string>> = {
  sm: "w-[3px] border-t-[1px]",
  md: "w-[4px] border-t-[2px]",
  lg: "w-[10px] border-t-[2px]",
};

const PRESENCE_SIZE_CLASS: Record<AvatarSize, string> = {
  xs: "size-1.5",
  sm: "size-2",
  md: "size-2.5",
  lg: "size-5",
};

const EMOJI_SIZE_CLASS: Record<AvatarSize, string> = {
  xs: "text-[11px]",
  sm: "text-[13px]",
  md: "text-[17px]",
  lg: "text-[40px]",
};

export interface AvatarProps {
  /** Usado para gerar as iniciais quando não há emoji. */
  name: string;
  color: AvatarColor;
  /**
   * §6.4.2 (emenda de 2026-12-08) — cor livre `#rrggbb`. Presente, pinta o fundo no lugar de
   * `color`, com a tinta escolhida por contraste.
   */
  rgb?: string;
  /** Id da foto de perfil. Enquanto os bytes não chegam (ou se não chegarem), ficam as iniciais. */
  imageId?: string;
  /** A imagem escolhida e ainda não salva, em `data:` URL. Vale no lugar de `imageId`. */
  imageSrc?: string;
  size?: AvatarSize;
  /** Ícone de comunidade pode ser um emoji em vez de iniciais (§2). */
  emoji?: string;
  /** Camada opcional: dot de presença (§5.4, §6). */
  presence?: PresenceStatus;
  /**
   * Cor da superfície atrás do avatar — o dot recebe uma borda de 2px nela
   * para "recortar" do avatar (§5.4).
   */
  presenceRingClass?: string;
  /**
   * Camada opcional: fala ativa (§5.4). Diferenciável da presença por
   * *forma e movimento* (anel + waveform), nunca só por matiz.
   */
  speaking?: boolean;
  /** Avatar de pessoa é `radius-full`; ícone de comunidade, `radius-lg`. */
  shape?: "circle" | "squircle";
  className?: string;
}

export function Avatar({
  name,
  color,
  rgb,
  imageId,
  imageSrc,
  size = "md",
  emoji,
  presence,
  presenceRingClass = "border-surface-app",
  speaking = false,
  shape = "circle",
  className,
}: AvatarProps) {
  // Invisível é exibido como offline: dot vazado, sem preenchimento (§5.4).
  const isOfflineDot = presence === "offline" || presence === "invisible";
  const salva = useAvatarImage(imageSrc === undefined ? imageId : undefined);
  const foto = imageSrc ?? salva;
  const forma = shape === "circle" ? "rounded-full" : "rounded-lg";

  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <span
        className={cn(
          "inline-flex select-none items-center justify-center font-semibold",
          rgb === undefined && "text-surface-app",
          SIZE_CLASS[size],
          rgb === undefined && AVATAR_BG_CLASS[color],
          forma,
          foto !== null ? "overflow-hidden" : "inset-ring inset-ring-border-default",
        )}
        style={rgb !== undefined ? { backgroundColor: rgb, color: tintaSobre(rgb) } : undefined}
        aria-hidden="true"
      >
        {foto !== null ? (
          <img src={foto} alt="" className={cn("size-full object-cover", forma)} draggable={false} />
        ) : emoji ? (
          <span className={EMOJI_SIZE_CLASS[size]}>{emoji}</span>
        ) : (
          <Monogram name={name} />
        )}
      </span>

      {speaking && (
        <>
          <span
            className={cn(
              "pointer-events-none absolute -inset-0.5 border-presence-online",
              // Em miniatura o anel afina, mas continua sendo anel — reduzir
              // fala ativa a uma cor estática quebraria §5.4.
              size === "xs" ? "border-[1.5px]" : "border-2",
              "animate-speaking-ring",
              shape === "circle" ? "rounded-full" : "rounded-lg",
            )}
            aria-hidden="true"
          />
          {/* Barras de waveform: a segunda pista de diferenciação exigida
              por §5.4 — forma + movimento, não só cor. Na miniatura de 20px
              da barra de chamada elas não caberiam sem virar sujeira; lá
              §9 (2.3.1) pede só o anel afinado. */}
          <span
            className={cn(
              "pointer-events-none absolute -right-1 -bottom-1 flex items-end gap-px",
              size === "xs" && "hidden",
            )}
            aria-hidden="true"
          >
            {[0, 1, 2].map((bar) => (
              <span
                key={bar}
                className="w-0.5 animate-speaking-ring rounded-full bg-presence-online"
                style={{
                  height: [4, 7, 5][bar],
                  animationDelay: `${bar * 160}ms`,
                }}
              />
            ))}
          </span>
        </>
      )}

      {presence !== undefined && (
        <span
          className={cn(
            "absolute right-0 bottom-0 rounded-full border-2",
            PRESENCE_SIZE_CLASS[size],
            presenceRingClass,
            // Offline é dot vazado, sem preenchimento (§5.4).
            isOfflineDot
              ? "bg-surface-app ring-2 ring-presence-offline ring-inset"
              : PRESENCE_BG_CLASS[presence],
          )}
          role="img"
          aria-label={PRESENCE_LABEL[presence]}
          data-presenca={presence}
        >
          {/* §5.4 (emenda de 2026-12-10) — cor nunca é a única pista: ausente é lua,
              ocupado leva uma barra. Na miniatura `xs` não há onde desenhar forma. */}
          {presence === "idle" && LUA_POR_TAMANHO[size] !== undefined && (
            <span
              data-forma="lua"
              className={cn("absolute size-0 rounded-full border-solid [border-color:inherit]", LUA_POR_TAMANHO[size])}
            />
          )}
          {presence === "dnd" && BARRA_POR_TAMANHO[size] !== undefined && (
            <span
              data-forma="barra"
              className={cn(
                "absolute top-1/2 left-1/2 h-0 -translate-x-1/2 -translate-y-1/2 border-solid [border-color:inherit]",
                BARRA_POR_TAMANHO[size],
              )}
            />
          )}
        </span>
      )}
    </span>
  );
}
