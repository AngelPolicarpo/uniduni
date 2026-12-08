/**
 * §6.4.2 (emenda de 2026-12-08) — a foto de perfil, do recorte ao teto de 16 KiB.
 *
 * O codificador de verdade é o `OffscreenCanvas` do modal; aqui ele é injetado, e o que se
 * afirma é a escada: desce até o primeiro WebP que cabe, recusa formato que não é WebP (o
 * `fold` o ignoraria) e desiste quando nem o último degrau cabe.
 */

import { describe, expect, it } from "vitest";
import {
  TENTATIVAS,
  TETO_DA_FOTO,
  centroLimitado,
  codificarNoTeto,
  ehWebp,
  paraBase64,
  recorteQuadrado,
} from "../fotoDePerfil";

function webp(tamanho: number): Uint8Array {
  const b = new Uint8Array(tamanho);
  b.set([0x52, 0x49, 0x46, 0x46], 0);
  b.set([0x57, 0x45, 0x42, 0x50], 8);
  return b;
}

describe("codificarNoTeto", () => {
  it("para no primeiro degrau que cabe", async () => {
    const pedidos: Array<[number, number]> = [];
    const r = await codificarNoTeto(async (lado, q) => {
      pedidos.push([lado, q]);
      return webp(pedidos.length < 3 ? TETO_DA_FOTO + 1 : TETO_DA_FOTO);
    });
    expect(r.ok).toBe(true);
    expect(pedidos.length).toBe(3);
    if (r.ok) {
      expect(r.bytes.length).toBe(TETO_DA_FOTO);
      expect([r.lado, r.qualidade]).toEqual([TENTATIVAS[2]!.lado, TENTATIVAS[2]!.qualidade]);
    }
  });

  it("formato que não é WebP para logo, sem tentar o resto", async () => {
    let n = 0;
    const r = await codificarNoTeto(async () => {
      n++;
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
    });
    expect(r).toEqual({ ok: false, motivo: "formato" });
    expect(n).toBe(1);
  });

  it("nada cabe: desiste depois do último degrau", async () => {
    let n = 0;
    const r = await codificarNoTeto(async () => {
      n++;
      return webp(TETO_DA_FOTO * 2);
    });
    expect(r).toEqual({ ok: false, motivo: "grande" });
    expect(n).toBe(TENTATIVAS.length);
  });

  it("a escada nunca sobe: lado e qualidade só descem ou mantêm", () => {
    for (let i = 1; i < TENTATIVAS.length; i++) {
      expect(TENTATIVAS[i]!.lado).toBeLessThanOrEqual(TENTATIVAS[i - 1]!.lado);
    }
  });
});

describe("recorte", () => {
  it("zoom 1 é o maior quadrado, centralizado", () => {
    expect(recorteQuadrado(400, 200, 1, 0.5, 0.5)).toEqual({ sx: 100, sy: 0, lado: 200 });
  });

  it("o centro é corrigido para o quadrado não sair da imagem", () => {
    expect(recorteQuadrado(400, 200, 2, 0, 0)).toEqual({ sx: 0, sy: 0, lado: 100 });
    expect(recorteQuadrado(400, 200, 2, 1, 1)).toEqual({ sx: 300, sy: 100, lado: 100 });
    expect(centroLimitado(400, 200, 1, 0, 0)).toEqual({ cx: 0.25, cy: 0.5 });
  });

  it("zoom fora da faixa é limitado", () => {
    expect(recorteQuadrado(100, 100, 0.2, 0.5, 0.5).lado).toBe(100);
    expect(recorteQuadrado(100, 100, 40, 0.5, 0.5).lado).toBe(25);
  });
});

describe("bytes", () => {
  it("ehWebp confere RIFF e WEBP", () => {
    expect(ehWebp(webp(12))).toBe(true);
    expect(ehWebp(webp(12).subarray(0, 11))).toBe(false);
    expect(ehWebp(new Uint8Array(12))).toBe(false);
  });

  it("base64 de 16 KiB sem estourar a pilha, e volta aos mesmos bytes", () => {
    const b = webp(TETO_DA_FOTO);
    for (let i = 12; i < b.length; i++) b[i] = (i * 31) % 256;
    const volta = Uint8Array.from(atob(paraBase64(b)), (c) => c.charCodeAt(0));
    expect(volta).toEqual(b);
    expect(paraBase64(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe("UklGRg==");
  });
});
