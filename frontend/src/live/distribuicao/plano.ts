/** Um único intermediário. A lista de destinatários vem do núcleo local de quem
 * apresenta. Anunciar disponibilidade para ajudar jamais torna alguém espectador. */
export interface Oferta {
  id: string;
  kbps: number;
  vendo: boolean;
}

export interface Ramo {
  raiz: string;
  filhos: string[];
  assiste: boolean;
}

export function ramos(tetos: ReadonlyMap<string, number>, ofertas: readonly Oferta[]): Ramo[] {
  const pessoas = ofertas.filter(o => o.vendo && (tetos.get(o.id) ?? 0) >= 400);
  if (pessoas.length < 3) return [];
  // Preferir quem já receberia uma cópia. Desempate estável para não trocar a rota
  // a cada pequena oscilação de latência.
  const capacidade = (o: Oferta) => Math.min(8, Math.floor(o.kbps / 600));
  const ordem = (a: Oferta, b: Oferta) => capacidade(b) - capacidade(a) || a.id.localeCompare(b.id);
  const livres = new Set(pessoas.sort(ordem).map(o => o.id));
  const candidatos = [...pessoas, ...ofertas.filter(o => !o.vendo && !tetos.has(o.id)).sort(ordem)];
  const resultado: Ramo[] = [];
  for (const o of candidatos) {
    if (o.kbps < 600 || (o.vendo && !livres.has(o.id))) continue;
    const destinos = [...livres].reverse().filter(k => k !== o.id);
    const n = Math.min(2, destinos.length, Math.floor(o.kbps / 600));
    if (n < (o.vendo ? 1 : 2)) continue;
    const filhos = destinos.slice(0, n);
    livres.delete(o.id);
    for (const id of filhos) livres.delete(id);
    resultado.push({ raiz: o.id, filhos, assiste: o.vendo });
  }
  return resultado;
}

export function destinatarios(r: Ramo): string[] {
  return r.assiste ? [r.raiz, ...r.filhos] : r.filhos;
}

/** O teto do vídeo comum respeita os destinatários e o limite de envio de cada colaborador. */
export function tetoComum(plano: Ramo[], tetos: ReadonlyMap<string, number>, ofertas: readonly Oferta[]): number {
  let teto = 2500;
  for (const r of plano) {
    const ajudante = ofertas.find(o => o.id === r.raiz);
    teto = Math.min(teto, Math.floor((ajudante?.kbps ?? 0) / r.filhos.length));
    for (const id of destinatarios(r)) teto = Math.min(teto, tetos.get(id) ?? 0);
  }
  return teto;
}
