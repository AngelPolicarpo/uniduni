/**
 * §6.4.2 (emenda de 2026-12-08) — a foto de perfil, do arquivo escolhido aos bytes que vão no
 * `identity.update`.
 *
 * A foto vai **no log** (o host nunca recebe bytes de blob, §13.1), então ela tem teto de
 * protocolo: `AVATAR_IMAGE_MAX_BYTES`, 16 KiB, WebP. Este módulo é a parte pura do caminho —
 * o recorte quadrado, a escada de tentativas até caber no teto e a conversão para base64 —; o
 * desenho e o codificador de verdade (`OffscreenCanvas.convertToBlob`) ficam no modal, e
 * entram aqui injetados, para que a escada seja testável sem canvas.
 */

/** O teto do núcleo (`AVATAR_IMAGE_MAX_BYTES`, §27.1). */
export const TETO_DA_FOTO = 16_384;

/** O lado da foto salva. 192 px cobre o avatar G (80 px) em tela de densidade 2 com folga. */
export const LADO_DA_FOTO = 192;

export const ZOOM_MINIMO = 1;
export const ZOOM_MAXIMO = 4;

/** Os tipos que o seletor oferece: o que o Chromium decodifica sem plugin. */
export const TIPOS_ACEITOS = "image/png,image/jpeg,image/webp,image/gif";

/**
 * A escada: primeiro baixa a qualidade no lado cheio, depois reduz o lado. Uma foto comum
 * cabe nos primeiros degraus; os últimos existem para imagem com muito detalhe (ruído,
 * texto), que o WebP comprime mal.
 */
export const TENTATIVAS: ReadonlyArray<{ readonly lado: number; readonly qualidade: number }> = [
  { lado: 192, qualidade: 0.85 },
  { lado: 192, qualidade: 0.75 },
  { lado: 192, qualidade: 0.65 },
  { lado: 192, qualidade: 0.5 },
  { lado: 160, qualidade: 0.6 },
  { lado: 160, qualidade: 0.45 },
  { lado: 128, qualidade: 0.55 },
  { lado: 128, qualidade: 0.4 },
  { lado: 96, qualidade: 0.5 },
];

export type Codificador = (lado: number, qualidade: number) => Promise<Uint8Array>;

/** O cabeçalho que o `fold` confere: `RIFF····WEBP`. */
export function ehWebp(b: Uint8Array): boolean {
  return (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  );
}

export type ResultadoDaCodificacao =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly lado: number; readonly qualidade: number }
  | { readonly ok: false; readonly motivo: "formato" | "grande" };

/**
 * Desce a escada até o primeiro WebP que cabe no teto. `formato` quando o codificador não
 * devolve WebP (um Chromium sem o codificador cairia em PNG, que o `fold` ignoraria).
 */
export async function codificarNoTeto(codificar: Codificador, teto = TETO_DA_FOTO): Promise<ResultadoDaCodificacao> {
  for (const { lado, qualidade } of TENTATIVAS) {
    const bytes = await codificar(lado, qualidade);
    if (!ehWebp(bytes)) return { ok: false, motivo: "formato" };
    if (bytes.length <= teto) return { ok: true, bytes, lado, qualidade };
  }
  return { ok: false, motivo: "grande" };
}

/**
 * O quadrado da imagem de origem que vira a foto. `zoom` 1 é o maior quadrado que cabe; o
 * centro (`cx`, `cy` em 0..1) é corrigido para o quadrado nunca sair da imagem.
 */
export function recorteQuadrado(
  largura: number,
  altura: number,
  zoom: number,
  cx: number,
  cy: number,
): { sx: number; sy: number; lado: number } {
  const z = Math.min(ZOOM_MAXIMO, Math.max(ZOOM_MINIMO, zoom));
  const lado = Math.min(largura, altura) / z;
  const limitar = (v: number, max: number) => Math.min(Math.max(0, v), Math.max(0, max));
  return {
    sx: limitar(cx * largura - lado / 2, largura - lado),
    sy: limitar(cy * altura - lado / 2, altura - lado),
    lado,
  };
}

/** O centro que mantém o recorte dentro da imagem — o arrastar não acumula excesso. */
export function centroLimitado(largura: number, altura: number, zoom: number, cx: number, cy: number): { cx: number; cy: number } {
  const { sx, sy, lado } = recorteQuadrado(largura, altura, zoom, cx, cy);
  return { cx: (sx + lado / 2) / largura, cy: (sy + lado / 2) / altura };
}

/** Base64 sem estourar a pilha: `String.fromCharCode(...bytes)` de 16 KiB passa do limite. */
export function paraBase64(bytes: Uint8Array): string {
  let binario = "";
  const passo = 0x2000;
  for (let i = 0; i < bytes.length; i += passo) {
    binario += String.fromCharCode(...bytes.subarray(i, i + passo));
  }
  return btoa(binario);
}
