import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ImageUp } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { Slider } from "../../components/ui/Slider";
import {
  LADO_DA_FOTO,
  TIPOS_ACEITOS,
  ZOOM_MAXIMO,
  ZOOM_MINIMO,
  centroLimitado,
  codificarNoTeto,
  paraBase64,
  recorteQuadrado,
} from "../../lib/fotoDePerfil";

/** O lado da prévia na tela; a foto salva tem `LADO_DA_FOTO`. */
const LADO_DA_PREVIA = 192;

const TEXTO_FORMATO = "Este computador não conseguiu gerar a foto em WebP. Tente outra imagem.";
const TEXTO_GRANDE = "Esta imagem tem detalhe demais para caber em 16 KB, mesmo reduzida. Tente aproximar ou outra imagem.";
const TEXTO_ABRIR = "Não foi possível abrir esta imagem. Use PNG, JPEG, WebP ou GIF.";

/**
 * §10, 3.1 (emenda de 2026-12-08) — escolher a foto de perfil.
 *
 * O arquivo é lido aqui mesmo (o caminho não cruza o IPC-R), recortado em quadrado —
 * arrastar move, o controle aproxima — e salvo como WebP de até 16 KiB, que é o teto do
 * protocolo: a foto vai no log, para aparecer mesmo com você offline (§6.4.2). Nada sai antes
 * de "Salvar".
 */
export function FotoDePerfilModal({
  onClose,
  onSalvar,
}: {
  onClose: () => void;
  onSalvar: (base64: string) => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const tela = useRef<HTMLCanvasElement>(null);
  const arrasto = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [imagem, setImagem] = useState<ImageBitmap | null>(null);
  const [zoom, setZoom] = useState(ZOOM_MINIMO);
  const [centro, setCentro] = useState({ cx: 0.5, cy: 0.5 });
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => () => imagem?.close(), [imagem]);

  // A prévia é o mesmo recorte que vai ser salvo, no lado da tela.
  useEffect(() => {
    const ctx = tela.current?.getContext("2d");
    if (!ctx || imagem === null) return;
    const { sx, sy, lado } = recorteQuadrado(imagem.width, imagem.height, zoom, centro.cx, centro.cy);
    ctx.clearRect(0, 0, LADO_DA_PREVIA, LADO_DA_PREVIA);
    ctx.drawImage(imagem, sx, sy, lado, lado, 0, 0, LADO_DA_PREVIA, LADO_DA_PREVIA);
  }, [imagem, zoom, centro]);

  async function abrir(arquivo: File | undefined) {
    if (arquivo === undefined) return;
    setErro(null);
    try {
      const bitmap = await createImageBitmap(arquivo);
      setImagem(bitmap);
      setZoom(ZOOM_MINIMO);
      setCentro({ cx: 0.5, cy: 0.5 });
    } catch {
      setErro(TEXTO_ABRIR);
    }
  }

  function moverPara(event: ReactPointerEvent<HTMLCanvasElement>) {
    const inicio = arrasto.current;
    if (inicio === null || imagem === null) return;
    // Arrastar a imagem para a direita mostra o que está à esquerda: o centro anda ao contrário.
    const { lado } = recorteQuadrado(imagem.width, imagem.height, zoom, inicio.cx, inicio.cy);
    const escala = lado / LADO_DA_PREVIA;
    const cx = inicio.cx - ((event.clientX - inicio.x) * escala) / imagem.width;
    const cy = inicio.cy - ((event.clientY - inicio.y) * escala) / imagem.height;
    setCentro(centroLimitado(imagem.width, imagem.height, zoom, cx, cy));
  }

  async function salvar() {
    if (imagem === null || salvando) return;
    setSalvando(true);
    setErro(null);
    try {
      const { sx, sy, lado } = recorteQuadrado(imagem.width, imagem.height, zoom, centro.cx, centro.cy);
      const r = await codificarNoTeto(async (saida, qualidade) => {
        const canvas = new OffscreenCanvas(saida, saida);
        const ctx = canvas.getContext("2d");
        if (ctx === null) return new Uint8Array();
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(imagem, sx, sy, lado, lado, 0, 0, saida, saida);
        const blob = await canvas.convertToBlob({ type: "image/webp", quality: qualidade });
        return new Uint8Array(await blob.arrayBuffer());
      });
      if (!r.ok) {
        setErro(r.motivo === "formato" ? TEXTO_FORMATO : TEXTO_GRANDE);
        return;
      }
      onSalvar(paraBase64(r.bytes));
      onClose();
    } catch {
      setErro(TEXTO_FORMATO);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Foto de perfil" size="sm">
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-secondary">
          A foto aparece para quem está nas suas comunidades e conversas, mesmo
          com você offline. Ela é reduzida a {LADO_DA_FOTO} px e até 16 KB.
        </p>

        <input
          ref={entrada}
          type="file"
          accept={TIPOS_ACEITOS}
          className="hidden"
          aria-label="Arquivo da foto"
          onChange={(event) => {
            void abrir(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />

        {imagem !== null ? (
          <>
            <canvas
              ref={tela}
              width={LADO_DA_PREVIA}
              height={LADO_DA_PREVIA}
              role="img"
              aria-label="Prévia da foto. Arraste para ajustar o enquadramento."
              className="size-48 cursor-grab touch-none self-center rounded-full bg-surface-app active:cursor-grabbing"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                arrasto.current = { x: event.clientX, y: event.clientY, ...centro };
              }}
              onPointerMove={moverPara}
              onPointerUp={() => {
                arrasto.current = null;
              }}
              onPointerCancel={() => {
                arrasto.current = null;
              }}
            />
            <Slider
              label="Aproximar"
              value={zoom}
              onChange={(z) => {
                setZoom(z);
                setCentro((c) => centroLimitado(imagem.width, imagem.height, z, c.cx, c.cy));
              }}
              min={ZOOM_MINIMO}
              max={ZOOM_MAXIMO}
              step={0.05}
              valueLabel={`${Math.round(zoom * 100)}%`}
            />
          </>
        ) : (
          <button
            type="button"
            onClick={() => entrada.current?.click()}
            className="flex size-48 flex-col items-center justify-center gap-2 self-center rounded-full border border-dashed border-border-strong text-meta text-text-secondary hover:bg-surface-primary"
          >
            <ImageUp size={24} strokeWidth={2} aria-hidden="true" />
            Escolher imagem
          </button>
        )}

        {erro !== null && (
          <p role="alert" className="text-meta text-feedback-danger">
            {erro}
          </p>
        )}

        <div className="mt-2 flex justify-between gap-2">
          {imagem !== null ? (
            <Button variant="ghost" size="sm" onClick={() => entrada.current?.click()}>
              Trocar imagem
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={() => void salvar()} disabled={imagem === null || salvando}>
              {salvando ? "Salvando…" : "Salvar"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
