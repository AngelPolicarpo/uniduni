// Um som parecido com fala: sílabas de vogais com formantes, consoantes de ruído, entonação e pausas. 48 kHz, mono.
import fs from 'node:fs';
import path from 'node:path';

const TAXA = 48_000;
const VOGAIS = [[730, 1090, 2440, 3400], [530, 1840, 2480, 3500], [270, 2290, 3010, 3700], [570, 840, 2410, 3300], [300, 870, 2240, 3200]];

class Ressoa {
  constructor() { this.y1 = 0; this.y2 = 0; }
  passa(x, f, banda) {
    const r = Math.exp((-Math.PI * banda) / TAXA), c = 2 * r * Math.cos((2 * Math.PI * f) / TAXA);
    const y = x * (1 - r) + c * this.y1 - r * r * this.y2;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** O bipe padrão do Chromium tem mais silêncio que voz. A fala repetível exercita o codec sob perda de pacotes. */
export function microfone(dir) {
  const som = new Float64Array(TAXA * 24);
  let semente = 7;
  const sorteio = () => ((semente = (Math.imul(semente, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const filtros = Array.from({ length: 4 }, () => new Ressoa()), chiado = new Ressoa();
  let i = 0, fase = 0, formantes = VOGAIS[0].slice();
  while (i < som.length) {
    const alvo = VOGAIS[Math.floor(sorteio() * 5)];
    const cons = Math.floor(TAXA * (0.03 + sorteio() * 0.06)), vog = Math.floor(TAXA * (0.09 + sorteio() * 0.14));
    const tipo = sorteio(), f0 = 105 + sorteio() * 45;
    for (let k = 0; k < cons && i < som.length; k++, i++) {
      const n = (sorteio() * 2 - 1) * Math.sin((Math.PI * k) / cons);
      som[i] = tipo < 0.4 ? 0.5 * chiado.passa(n, 5200, 1800) : tipo < 0.7 ? (k > cons * 0.6 ? 0.35 * chiado.passa(n, 2600, 1500) : 0) : 0.1 * chiado.passa(n, 900, 700);
    }
    for (let k = 0; k < vog && i < som.length; k++, i++) {
      const p = k / vog;
      for (let j = 0; j < 4; j++) formantes[j] += (alvo[j] - formantes[j]) * 0.0012;
      const f = f0 * (1 + 0.12 * Math.sin(Math.PI * p) + 0.01 * Math.sin((2 * Math.PI * 5 * i) / TAXA));
      fase += f / TAXA;
      if (fase >= 1) fase -= 1;
      // Pulso da glote: abre devagar e fecha de repente.
      const g = fase < 0.6 ? Math.sin((Math.PI * fase) / 1.2) ** 2 : fase < 0.7 ? 1 - (fase - 0.6) * 10 : 0;
      const env = Math.min(1, p * 8) * Math.min(1, (1 - p) * 6);
      const fonte = (g - 0.35 + 0.02 * (sorteio() * 2 - 1)) * env;
      som[i] = filtros.reduce((a, r, j) => a + r.passa(fonte, formantes[j], 70 + 40 * j) * [1, 0.7, 0.35, 0.15][j], 0) * 1.6;
    }
    if (sorteio() < 0.22) i += Math.floor(TAXA * (0.12 + sorteio() * 0.35));
  }
  let teto = 0;
  for (const x of som) teto = Math.max(teto, Math.abs(x));
  const b = Buffer.alloc(44 + som.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + som.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(TAXA, 24); b.writeUInt32LE(TAXA * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(som.length * 2, 40);
  som.forEach((x, n) => b.writeInt16LE(Math.round((x / teto) * 0.6 * 32767), 44 + n * 2));
  const arquivo = path.join(dir, 'fala.wav');
  fs.writeFileSync(arquivo, b);
  return arquivo;
}
