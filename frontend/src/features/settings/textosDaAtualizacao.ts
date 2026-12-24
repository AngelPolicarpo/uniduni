/** Uma linha das notas de versão, já sem marcação. */
export interface LinhaDasNotas {
  tipo: "titulo" | "item" | "texto";
  texto: string;
}

/**
 * As notas chegam do feed de versões do GitHub em HTML, e a tela mostrava as tags. O documento
 * do `DOMParser` é inerte (não roda script nem busca imagem), e dele só sai texto.
 */
export function lerNotasDaVersao(notas: string): LinhaDasNotas[] {
  const linhas: LinhaDasNotas[] = [];
  const incluir = (tipo: LinhaDasNotas["tipo"], bruto: string | null): void => {
    const texto = (bruto ?? "").replace(/\s+/g, " ").trim();
    if (texto !== "") linhas.push({ tipo, texto });
  };
  const percorrer = (pai: Element): void => {
    for (const no of pai.childNodes) {
      if (no.nodeType === Node.TEXT_NODE) {
        for (const linha of (no.textContent ?? "").split("\n")) incluir("texto", linha);
      } else if (no.nodeType === Node.ELEMENT_NODE) {
        const elemento = no as Element;
        if (/^H[1-6]$/.test(elemento.tagName)) incluir("titulo", elemento.textContent);
        else if (elemento.tagName === "LI") incluir("item", elemento.textContent);
        else if (/^(UL|OL|DIV|SECTION|BLOCKQUOTE)$/.test(elemento.tagName)) percorrer(elemento);
        else if (!/^(SCRIPT|STYLE)$/.test(elemento.tagName)) incluir("texto", elemento.textContent);
      }
    }
  };
  percorrer(new DOMParser().parseFromString(notas, "text/html").body);
  return linhas;
}

/**
 * O que houve com a atualização, para quem lê. O erro do atualizador vem em inglês e com o
 * endereço ou a pilha junto: ele fica no detalhe técnico, e aqui vai o que dá para fazer.
 */
export function motivoDaFalhaDeAtualizacao(mensagem: string): string {
  if (/ENOSPC|no space/i.test(mensagem)) {
    return "Falta espaço em disco para baixar a versão nova. Libere espaço e tente de novo.";
  }
  if (/sha512|checksum|signature/i.test(mensagem)) {
    return "O arquivo baixado chegou com problema e não foi instalado. Tente baixar de novo.";
  }
  if (/net::|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|socket hang up/i.test(mensagem)) {
    return "O Uniduni não conseguiu falar com o GitHub. Confira se este computador está na internet e tente de novo.";
  }
  return "A versão instalada continua funcionando. Tente de novo mais tarde.";
}
