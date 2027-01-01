import { FRAGMENTO } from "./canal";

/**
 * A chave de leitura vai pelo canal WebRTC autenticado com cada espectador da lista do
 * núcleo. A cada nova distribuição geramos outro par de assinatura e outra chave de
 * leitura. Mesmo quem assiste não assina em nome do apresentador. Nada vai para disco.
 */
const AES = "AES-GCM";
const ASSINATURA = "Ed25519";
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), n => n.toString(16).padStart(2, "0")).join("");
const ler = (s: string) => {
  if (!/^[a-f0-9]{64}$/.test(s)) throw new Error("Chave de vídeo inválida");
  return Uint8Array.from(s.match(/../g)!, v => parseInt(v, 16));
};

export async function novaDistribuicao() {
  const a = await crypto.subtle.generateKey({ name: AES, length: 256 }, true, ["encrypt"]);
  const par = await crypto.subtle.generateKey(ASSINATURA, false, ["sign", "verify"]) as CryptoKeyPair;
  const publica = hex(await crypto.subtle.exportKey("raw", par.publicKey));
  const leitura = hex(await crypto.subtle.exportKey("raw", a));
  const id = crypto.getRandomValues(new Uint8Array(8));
  const rota = hex(id.buffer);
  let n = 0;
  return {
    publica, leitura, rota,
    async selar(dados: ArrayBuffer, completo: boolean): Promise<ArrayBuffer> {
      if (++n > 0xffffffff) throw new Error("Sessão de vídeo esgotada");
      const cab = new Uint8Array(13);
      cab.set(id);
      new DataView(cab.buffer).setUint32(8, n);
      cab[12] = Number(completo);
      const cifrado = await crypto.subtle.encrypt({ name: AES, iv: cab.slice(0, 12), additionalData: cab }, a, dados);
      const pacote = new Uint8Array(13 + cifrado.byteLength + 64);
      pacote.set(cab);
      pacote.set(new Uint8Array(cifrado), 13);
      const assinatura = await crypto.subtle.sign(ASSINATURA, par.privateKey, pacote.subarray(0, -64));
      pacote.set(new Uint8Array(assinatura), pacote.length - 64);
      return pacote.buffer;
    },
  };
}

/** Um voluntário que não assiste só recebe a chave pública. */
export async function abrirDistribuicao(rota: string, publica: string, leitura?: string) {
  const verificar = await crypto.subtle.importKey("raw", ler(publica), ASSINATURA, false, ["verify"]);
  const a = leitura ? await crypto.subtle.importKey("raw", ler(leitura), AES, false, ["decrypt"]) : null;
  let anterior = 0;
  return async (pacote: ArrayBuffer) => {
    if (pacote.byteLength < 94 || hex(pacote.slice(0, 8)) !== rota) return null;
    const n = new DataView(pacote).getUint32(8);
    if (n <= anterior || !await crypto.subtle.verify(ASSINATURA, verificar, pacote.slice(-64), pacote.slice(0, -64))) return null;
    const dados = a ? await crypto.subtle.decrypt({
      name: AES, iv: pacote.slice(0, 12), additionalData: pacote.slice(0, 13),
    }, a, pacote.slice(13, -64)) : null;
    if (n <= anterior) return null;
    const lacuna = n !== anterior + 1;
    anterior = n;
    return { dados, n, completo: new Uint8Array(pacote)[12] === 1, lacuna };
  };
}

// O cabeçalho de fragmento repete rota e sequência. Há no máximo um quadro
// incompleto por fluxo. A assinatura é do quadro inteiro, nunca de um pedaço.
const CAB = 14;
const TAM = FRAGMENTO - CAB;
const MAX = 24;
export const rotaDe = (f: ArrayBuffer) => f.byteLength > CAB ? hex(f.slice(0, 8)) : "";

export function fragmentar(pacote: ArrayBuffer): ArrayBuffer[] {
  const n = Math.ceil(pacote.byteLength / TAM);
  if (n > MAX || pacote.byteLength < 13) return [];
  return Array.from({ length: n }, (_, i) => {
    const parte = pacote.slice(i * TAM, (i + 1) * TAM);
    const f = new Uint8Array(CAB + parte.byteLength);
    f.set(new Uint8Array(pacote, 0, 12));
    f[12] = i;
    f[13] = n;
    f.set(new Uint8Array(parte), CAB);
    return f.buffer;
  });
}

export class Montagem {
  #seq = 0;
  #n = 0;
  #partes: ArrayBuffer[] = [];
  recebe(f: ArrayBuffer): ArrayBuffer | null {
    if (f.byteLength <= CAB || f.byteLength > FRAGMENTO) return null;
    const v = new DataView(f);
    const seq = v.getUint32(8), i = v.getUint8(12), n = v.getUint8(13);
    if (!n || n > MAX || i >= n || (i < n - 1 && f.byteLength !== FRAGMENTO)) return null;
    if (i === 0) {
      this.#seq = seq;
      this.#n = n;
      this.#partes = [];
    }
    if (seq !== this.#seq || n !== this.#n || this.#partes.length !== i) return null;
    this.#partes.push(f.slice(CAB));
    if (i + 1 < n) return null;
    const pacote = new Uint8Array(i * TAM + f.byteLength - CAB);
    this.#partes.forEach((p, j) => pacote.set(new Uint8Array(p), j * TAM));
    this.#partes = [];
    return pacote.buffer;
  }
}
