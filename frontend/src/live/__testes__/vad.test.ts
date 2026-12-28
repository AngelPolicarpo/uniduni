/** Quem está falando (§17.6): o nível do microfone, e quando ele acende e apaga o anel. */
import { describe, expect, it } from "vitest";

import { estaFalando, nivelDe } from "../vad";

/** Um medidor que guarda estas amostras, de -1 a 1. */
const medidor = (onda: (i: number) => number): AnalyserNode =>
  ({
    getByteTimeDomainData: (a: Uint8Array) => {
      for (let i = 0; i < a.length; i++) a[i] = Math.round(128 + 127 * onda(i));
    },
  }) as unknown as AnalyserNode;
const amostras = new Uint8Array(8_192);
const quadrada = (i: number): number => (i % 2 === 0 ? 1 : -1);

describe("o nível do microfone", () => {
  it("vai do silêncio ao mais alto que ele dá", () => {
    expect(nivelDe(medidor(() => 0), amostras)).toBe(0);
    expect(nivelDe(medidor(quadrada), amostras)).toBeCloseTo(1, 1);
    expect(nivelDe(medidor((i) => quadrada(i) / 4), amostras)).toBeCloseTo(0.25, 1);
  });

  it("é o do trecho mais alto: uma sílaba entre dois silêncios vale o que ela foi", () => {
    // Onze milissegundos de voz em cento e setenta de medida: a média deles diria quatro vezes menos.
    const silaba = medidor((i) => (i >= 3_072 && i < 3_584 ? quadrada(i) / 2 : 0));
    expect(nivelDe(silaba, amostras)).toBeCloseTo(0.5, 1);
  });
});

describe("o anel de quem fala", () => {
  it("acende acima do limiar e só apaga bem abaixo dele, para não piscar", () => {
    expect([0.05, 0.1, 0.11].map((n) => estaFalando(n, 0.1, false))).toEqual([false, false, true]);
    expect([0.09, 0.061, 0.059].map((n) => estaFalando(n, 0.1, true))).toEqual([true, true, false]);
  });

  it("com a sensibilidade no máximo, só o silêncio inteiro o apaga", () => {
    expect([estaFalando(0.001, 0, false), estaFalando(0, 0, true)]).toEqual([true, false]);
  });
});
