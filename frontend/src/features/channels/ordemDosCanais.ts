/**
 * Onde um canal vai cair, em termos que `channel.move` entende (`backend-v2.md` §15.4).
 *
 * A op endereça posição pelo vizinho de cima (`afterChannelId`); sem ele o núcleo põe o
 * canal no **topo** da categoria (§6.4.1, emenda de 2026-12-11). Tudo aqui é função pura
 * da lista que está na tela, para o arrasto e os itens de menu decidirem igual.
 */

/** A fresta em que o canal arrastado vai cair. */
export interface DestinoDoCanal {
  categoryId: string;
  /**
   * Índice da fresta na lista da categoria **como está na tela**, com o próprio canal
   * ainda nela: 0 é antes da primeira linha, `n` é depois da última.
   */
  posicao: number;
  /** Solto no cabeçalho de categoria recolhida: vai para o fim, sem linha à vista. */
  recolhida: boolean;
}

/** De onde o canal sai: a categoria e o índice dele nela. */
export interface OrigemDoCanal {
  categoryId: string;
  indice: number;
}

/** O que `channel.move` recebe além da categoria. */
export type DicaDePosicao = { afterChannelId?: string };

/**
 * O vizinho de cima no destino, ou `null` quando o destino é o lugar onde o canal já está
 * (as duas frestas coladas nele) — soltar ali não manda op nenhuma.
 */
export function dicaParaMover(
  origem: OrigemDoCanal,
  idsDoDestino: readonly string[],
  destino: Pick<DestinoDoCanal, "categoryId" | "posicao">,
  channelId: string,
): DicaDePosicao | null {
  const mesma = origem.categoryId === destino.categoryId;
  if (mesma && (destino.posicao === origem.indice || destino.posicao === origem.indice + 1)) {
    return null;
  }
  const semEle = idsDoDestino.filter((id) => id !== channelId);
  // Na mesma categoria, tirar o canal da lista puxa as frestas de baixo uma casa para cima.
  const posicao = mesma && origem.indice < destino.posicao ? destino.posicao - 1 : destino.posicao;
  const acima = semEle[posicao - 1];
  return acima === undefined ? {} : { afterChannelId: acima };
}

/** "Mover para cima" (3.4): `null` quando o canal já é o primeiro da categoria. */
export function dicaParaSubir(ids: readonly string[], channelId: string): DicaDePosicao | null {
  const indice = ids.indexOf(channelId);
  if (indice <= 0) return null;
  const acima = ids[indice - 2];
  return acima === undefined ? {} : { afterChannelId: acima };
}

/** "Mover para baixo" (3.4): `null` quando o canal já é o último da categoria. */
export function dicaParaDescer(ids: readonly string[], channelId: string): DicaDePosicao | null {
  const indice = ids.indexOf(channelId);
  if (indice < 0 || indice >= ids.length - 1) return null;
  return { afterChannelId: ids[indice + 1]! };
}

/**
 * O fim da categoria (`frontend.md` §14, emenda de 2026-12-11): o último canal dela como
 * vizinho de cima, tirando o próprio canal. Categoria vazia é o topo, que é o mesmo lugar.
 */
export function dicaParaOFim(ids: readonly string[], channelId?: string): DicaDePosicao {
  const semEle = channelId === undefined ? ids : ids.filter((id) => id !== channelId);
  const ultimo = semEle[semEle.length - 1];
  return ultimo === undefined ? {} : { afterChannelId: ultimo };
}

/**
 * A fresta sob o ponteiro, pelos retângulos reais das linhas (`[data-alvo-canal]`) e dos
 * cabeçalhos de categoria (`[data-alvo-categoria]`) dentro de `caixa`. Vence o alvo mais
 * perto na vertical — o espaço entre duas categorias também é destino.
 *
 * - Na linha: a metade de cima é a fresta antes dela, a de baixo, a fresta depois.
 * - No cabeçalho de categoria aberta: o topo dela. Recolhida: o fim.
 */
export function destinoNoPonto(caixa: HTMLElement, y: number): DestinoDoCanal | null {
  const alvos = caixa.querySelectorAll<HTMLElement>("[data-alvo-canal], [data-alvo-categoria]");
  let melhor: { el: HTMLElement; r: DOMRect; distancia: number } | null = null;
  for (const el of alvos) {
    const r = el.getBoundingClientRect();
    const distancia = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (melhor === null || distancia < melhor.distancia) melhor = { el, r, distancia };
  }
  if (melhor === null) return null;
  const { el, r } = melhor;

  const categoria = el.dataset["alvoCategoria"];
  if (categoria !== undefined) {
    const recolhida = el.dataset["recolhida"] === "true";
    const total = Number(el.dataset["total"] ?? 0);
    return { categoryId: categoria, posicao: recolhida ? total : 0, recolhida };
  }

  const categoryId = el.dataset["categoria"];
  const indice = Number(el.dataset["indice"]);
  if (categoryId === undefined || Number.isNaN(indice)) return null;
  const antes = y < r.top + r.height / 2;
  return { categoryId, posicao: antes ? indice : indice + 1, recolhida: false };
}

// ─── Categorias (`category.move`, emenda de 2026-12-11) ─────────────────────────────────

/** O que `category.move` recebe além da categoria (`backend-v2.md` §15.4). */
export type DicaDeCategoria = { afterCategoryId?: string };

function comoCategoria(dica: DicaDePosicao | null): DicaDeCategoria | null {
  if (dica === null) return null;
  return dica.afterChannelId === undefined ? {} : { afterCategoryId: dica.afterChannelId };
}

/**
 * A mesma regra de `dicaParaMover`, numa lista só: `posicao` é a fresta entre categorias
 * como estão na tela, com a arrastada ainda nela. `null` quando soltar não muda nada.
 */
export function dicaParaMoverCategoria(
  ids: readonly string[],
  categoryId: string,
  posicao: number,
): DicaDeCategoria | null {
  const indice = ids.indexOf(categoryId);
  if (indice < 0) return null;
  return comoCategoria(dicaParaMover({ categoryId: "", indice }, ids, { categoryId: "", posicao }, categoryId));
}

/** "Mover para cima" no menu da categoria (3.4). */
export function dicaParaSubirCategoria(ids: readonly string[], categoryId: string): DicaDeCategoria | null {
  return comoCategoria(dicaParaSubir(ids, categoryId));
}

/** "Mover para baixo" no menu da categoria (3.4). */
export function dicaParaDescerCategoria(ids: readonly string[], categoryId: string): DicaDeCategoria | null {
  return comoCategoria(dicaParaDescer(ids, categoryId));
}

/**
 * A fresta entre categorias sob o ponteiro, pelos retângulos das seções inteiras
 * (`[data-alvo-secao]`, cabeçalho e canais): vence a mais perto na vertical; a metade de
 * cima é a fresta antes dela, a de baixo, a fresta depois.
 */
export function posicaoDaCategoriaNoPonto(caixa: HTMLElement, y: number): number | null {
  let melhor: { indice: number; r: DOMRect; distancia: number } | null = null;
  for (const el of caixa.querySelectorAll<HTMLElement>("[data-alvo-secao]")) {
    const indice = Number(el.dataset["indiceCategoria"]);
    if (Number.isNaN(indice)) continue;
    const r = el.getBoundingClientRect();
    const distancia = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (melhor === null || distancia < melhor.distancia) melhor = { indice, r, distancia };
  }
  if (melhor === null) return null;
  return y < melhor.r.top + melhor.r.height / 2 ? melhor.indice : melhor.indice + 1;
}
