import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { Check, Pipette } from "lucide-react";
import { cn } from "../../lib/cn";
import { tintaSobre, contraste, hexParaRgb, hsvParaRgb, normalizarHex, rgbParaHex, rgbParaHsv } from "../../lib/cor";
import type { Hsv } from "../../lib/cor";
import { Button } from "./Button";

/**
 * Seletor de cor (§6, emenda de 2026-12-08) — as cores curadas primeiro, e uma cor livre
 * depois, num painel que abre no próprio lugar.
 *
 * **Inline, não popover.** Ele mora em telas de configuração, que são `Modal` com
 * `showModal()`: um `Popover` (que usa `show()`) abriria fora da camada de topo e ficaria
 * por baixo do scrim.
 *
 * O que viaja é decidido por quem usa: a cor curada é um id do catálogo, a livre é
 * `#rrggbb`. Este componente não sabe de fio.
 */

export interface AmostraDeCor {
  readonly id: string;
  readonly hex: string;
  readonly label: string;
}

export type EscolhaDeCor = { readonly tipo: "curada"; readonly id: string } | { readonly tipo: "livre"; readonly hex: string };

export interface AvisoDeContraste {
  /** A cor contra a qual a escolhida precisa ser legível. */
  readonly fundo: string;
  readonly minimo: number;
  readonly texto: string;
}

export interface ColorPickerProps {
  label: string;
  /** O título logo acima já diz o mesmo: o rótulo fica só para o leitor de tela. */
  rotuloOculto?: boolean;
  amostras: readonly AmostraDeCor[];
  value: EscolhaDeCor;
  onChange: (escolha: EscolhaDeCor) => void;
  /**
   * Com um rótulo, a cor livre só sai no clique desse botão — para quando cada mudança
   * custa uma escrita no log (cor do avatar). Sem ele, a cor livre sai enquanto se arrasta
   * (rascunho de cargo, cor de destaque local).
   */
  rotuloAplicar?: string;
  aviso?: AvisoDeContraste;
  disabled?: boolean;
}

const LADO_DA_AREA = 160;

export function ColorPicker({
  label,
  rotuloOculto = false,
  amostras,
  value,
  onChange,
  rotuloAplicar,
  aviso,
  disabled = false,
}: ColorPickerProps) {
  const id = useId();
  const hexAtual = value.tipo === "livre" ? value.hex : (amostras.find((a) => a.id === value.id)?.hex ?? "#7b6ef6");
  const [aberto, setAberto] = useState(value.tipo === "livre");
  const [hsv, setHsv] = useState<Hsv>(() => rgbParaHsv(hexParaRgb(hexAtual)));
  const [campo, setCampo] = useState(hexAtual);
  const area = useRef<HTMLDivElement>(null);

  const rascunho = rgbParaHex(hsvParaRgb(hsv));

  // A cor que chega de fora (reverter de recusa, outra janela, `aplicarRemoto`) manda no
  // rascunho — exceto enquanto o painel está aberto com uma escolha ainda não aplicada.
  const ultimoDeFora = useRef(hexAtual);
  useEffect(() => {
    if (ultimoDeFora.current === hexAtual) return;
    ultimoDeFora.current = hexAtual;
    setHsv(rgbParaHsv(hexParaRgb(hexAtual)));
    setCampo(hexAtual);
  }, [hexAtual]);

  function mudarRascunho(proximo: Hsv) {
    setHsv(proximo);
    const hex = rgbParaHex(hsvParaRgb(proximo));
    setCampo(hex);
    if (rotuloAplicar === undefined) onChange({ tipo: "livre", hex });
  }

  function pela(event: PointerEvent<HTMLDivElement>) {
    const r = area.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return;
    const s = Math.min(1, Math.max(0, (event.clientX - r.left) / r.width));
    const v = Math.min(1, Math.max(0, 1 - (event.clientY - r.top) / r.height));
    mudarRascunho({ ...hsv, s, v });
  }

  function teclado(event: KeyboardEvent<HTMLDivElement>) {
    const passo = event.shiftKey ? 0.1 : 0.02;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-passo, 0],
      ArrowRight: [passo, 0],
      ArrowUp: [0, passo],
      ArrowDown: [0, -passo],
    };
    const d = delta[event.key];
    if (!d) return;
    event.preventDefault();
    mudarRascunho({
      ...hsv,
      s: Math.min(1, Math.max(0, hsv.s + d[0])),
      v: Math.min(1, Math.max(0, hsv.v + d[1])),
    });
  }

  const corDaMatiz = rgbParaHex(hsvParaRgb({ h: hsv.h, s: 1, v: 1 }));
  const campoValido = normalizarHex(campo);
  const pouco = aviso !== undefined && contraste(rascunho, aviso.fundo) < aviso.minimo;
  const livreSelecionada = value.tipo === "livre";

  return (
    // Bloqueado apaga as cores que não valem, e só elas: o rótulo e a cor em uso continuam legíveis.
    <div className="flex flex-col gap-2">
      <p id={`${id}-rotulo`} className={rotuloOculto ? "sr-only" : "text-meta font-semibold text-text-secondary"}>
        {label}
      </p>

      <div role="group" aria-labelledby={`${id}-rotulo`} className="flex flex-wrap items-center gap-2">
        {amostras.map((a) => {
          const marcada = value.tipo === "curada" && value.id === a.id;
          return (
            <button
              key={a.id}
              type="button"
              aria-label={a.label}
              title={a.label}
              aria-pressed={marcada}
              disabled={disabled}
              onClick={() => {
                setAberto(false);
                onChange({ tipo: "curada", id: a.id });
              }}
              style={{ backgroundColor: a.hex, color: tintaSobre(a.hex) }}
              className={cn(
                "grid size-7 place-items-center rounded-full transition-transform duration-(--duration-fast) motion-safe:enabled:hover:scale-110",
                marcada && "ring-2 ring-border-strong ring-offset-2 ring-offset-surface-elevated",
                disabled && "cursor-not-allowed",
                disabled && !marcada && "opacity-30",
              )}
            >
              {marcada && <Check size={16} strokeWidth={3} aria-hidden="true" />}
            </button>
          );
        })}

        <button
          type="button"
          aria-label="Cor personalizada"
          title="Cor personalizada"
          aria-pressed={livreSelecionada}
          aria-expanded={aberto}
          aria-controls={`${id}-painel`}
          disabled={disabled}
          onClick={() => setAberto((a) => !a)}
          style={
            livreSelecionada
              ? { backgroundColor: value.hex }
              : { backgroundImage: "conic-gradient(#f44, #fd4, #4f6, #4df, #46f, #e4f, #f44)" }
          }
          className={cn(
            "inline-flex size-7 items-center justify-center rounded-full",
            livreSelecionada && "ring-2 ring-border-strong ring-offset-2 ring-offset-surface-elevated",
            disabled && "cursor-not-allowed",
            disabled && !livreSelecionada && "opacity-30",
          )}
        >
          {livreSelecionada ? (
            <Check size={16} strokeWidth={3} aria-hidden="true" color={tintaSobre(value.hex)} />
          ) : (
            <Pipette size={14} strokeWidth={2} aria-hidden="true" className="text-surface-app opacity-80" />
          )}
        </button>
      </div>

      {aberto && !disabled && (
        <div
          id={`${id}-painel`}
          className="mt-1 flex flex-col gap-3 rounded-md border border-border-default bg-surface-app p-3"
        >
          <div className="flex gap-3">
            <div
              ref={area}
              role="slider"
              tabIndex={0}
              aria-label="Saturação e brilho"
              // O leitor de tela ouvia o hex, que não diz para onde a seta leva; o slider é de
              // duas dimensões, e o texto diz as duas (emenda de 2026-12-11).
              aria-valuetext={`Saturação ${Math.round(hsv.s * 100)}%, brilho ${Math.round(hsv.v * 100)}%`}
              aria-valuenow={Math.round(hsv.s * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                pela(e);
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) pela(e);
              }}
              onKeyDown={teclado}
              style={{
                width: LADO_DA_AREA,
                height: LADO_DA_AREA * 0.75,
                backgroundColor: corDaMatiz,
                backgroundImage:
                  "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)",
              }}
              className="relative shrink-0 cursor-crosshair touch-none rounded-md focus-visible:outline-2 focus-visible:outline-accent-default"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute size-3 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
                style={{ left: `${hsv.s * 100}%`, bottom: `${hsv.v * 100}%` }}
              />
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <span
                aria-hidden="true"
                className="h-10 w-full rounded-md border border-border-default"
                style={{ backgroundColor: rascunho }}
              />
              <label className="flex flex-col gap-1">
                <span className="text-caption text-text-secondary uppercase">Hex</span>
                <input
                  value={campo}
                  spellCheck={false}
                  autoComplete="off"
                  maxLength={7}
                  aria-invalid={campoValido === null}
                  aria-describedby={campoValido === null ? `${id}-hex-erro` : undefined}
                  onChange={(e) => {
                    setCampo(e.target.value);
                    const hex = normalizarHex(e.target.value);
                    if (hex !== null && /^#?[0-9a-fA-F]{6}$/.test(e.target.value.trim())) {
                      mudarRascunho(rgbParaHsv(hexParaRgb(hex)));
                    }
                  }}
                  onBlur={() => {
                    if (campoValido !== null) mudarRascunho(rgbParaHsv(hexParaRgb(campoValido)));
                    else setCampo(rascunho);
                  }}
                  className={cn(
                    "h-8 w-full rounded-md border bg-surface-primary px-2 font-mono text-meta text-text-primary",
                    campoValido === null ? "border-feedback-danger" : "border-border-default",
                  )}
                />
                {/* A borda vermelha sozinha era cor como única pista (§5.4). */}
                {campoValido === null && (
                  <span id={`${id}-hex-erro`} className="text-meta text-feedback-danger">
                    Use seis dígitos hexadecimais, como #3A7BD5.
                  </span>
                )}
              </label>
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-caption text-text-secondary uppercase">Matiz</span>
            <input
              type="range"
              min={0}
              max={359}
              value={Math.round(hsv.h)}
              onChange={(e) => mudarRascunho({ ...hsv, h: Number(e.target.value) })}
              className={cn(
                "h-2 w-full cursor-pointer appearance-none rounded-full",
                "bg-[linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)]",
                "[&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none",
                "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2",
                "[&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-transparent",
              )}
            />
          </label>

          {pouco && (
            <p role="status" className="text-meta text-feedback-warning">
              {aviso.texto}
            </p>
          )}

          {rotuloAplicar !== undefined && (
            <Button
              size="sm"
              className="self-start"
              disabled={livreSelecionada && value.hex === rascunho}
              onClick={() => onChange({ tipo: "livre", hex: rascunho })}
            >
              {rotuloAplicar}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
