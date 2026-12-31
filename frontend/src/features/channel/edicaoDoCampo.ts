import { codePoints } from "../../lib/texto";
import type { AttachmentKind } from "../../domain/types";
import type { AnexoDoRascunho } from "./composerAttachment";

/**
 * Escrever no campo de mensagem por código: emoji, menção e formatação.
 *
 * Trocar o `value` pelo estado zera a pilha de desfazer do navegador: depois de um emoji, o
 * `Ctrl+Z` não trazia de volta nem o que a própria pessoa tinha digitado. O `insertText` entra
 * nessa pilha e dispara o `input` de sempre, então o estado chega pelo `onChange` da digitação.
 */
export function trocarTrecho(
  el: HTMLTextAreaElement,
  inicio: number,
  fim: number,
  novo: string,
): void {
  el.focus();
  el.setSelectionRange(inicio, fim);
  if (inicio === fim && novo === "") return;

  // Opcional porque o DOM dos testes não tem o comando.
  const editar = document.execCommand as typeof document.execCommand | undefined;
  const feito =
    novo === ""
      ? editar?.call(document, "delete")
      : editar?.call(document, "insertText", false, novo);
  if (feito === true) return;

  el.setRangeText(novo, inicio, fim, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * O que vai ao log (§8.6): o fim é aparado, a quebra de linha fica. O recuo da primeira linha
 * também: ele é da pessoa, e apará-lo desalinhava código colado. Só linha vazia no topo sai.
 */
export function conteudoDaMensagem(texto: string): string {
  return texto.replace(/^(?:[^\S\n]*\n)+/, "").trimEnd();
}

const rotulos = ["Imagem", "Vídeo", "Áudio", "Documento"];

/** O registro não distingue o rótulo automático de uma legenda literalmente igual a ele.
 * Mantém o original na busca, na edição e nas respostas. */
export function apenasRotuloDeMidia(texto: string | null, tipo: AttachmentKind | undefined) {
  return (tipo === "image" && texto === rotulos[0]) || (tipo === "video" && texto === rotulos[1]);
}

/** Os dois registros exigem texto. O nome do arquivo fica fora do Markdown e das menções. */
export function conteudoParaEnvio(texto: string, anexo: AnexoDoRascunho | null): string {
  const escrito = conteudoDaMensagem(texto);
  if (escrito) return escrito;
  if (anexo?.fase === "colado") return rotulos[0];
  if (anexo?.fase !== "pronto") return "";
  return rotulos[anexo.guardado.kind] ?? "Arquivo";
}

/** §8.6 — o teto de `content` no núcleo, no canal e na conversa direta, em code points. */
export const LIMITE_DA_MENSAGEM = 4000;

/** A partir daqui a tela diz quanto falta. */
const PERTO_DO_LIMITE = 200;

/**
 * Quantos caracteres ainda cabem (negativo: quantos passaram), ou `null` longe do limite. Sem
 * isto o texto saía do campo e virava uma mensagem que o núcleo recusa em toda tentativa.
 */
export function restamPertoDoLimite(conteudo: string): number | null {
  // Um code point nunca ocupa menos que uma unidade de `length`: texto curto nem é contado.
  if (conteudo.length < LIMITE_DA_MENSAGEM - PERTO_DO_LIMITE) return null;
  const restam = LIMITE_DA_MENSAGEM - codePoints(conteudo);
  return restam <= PERTO_DO_LIMITE ? restam : null;
}

/** As marcas que os botões e os atalhos aplicam (§6, barra do composer). */
export type Marca = "**" | "*" | "`";

export interface TrocaDeMarca {
  inicio: number;
  fim: number;
  novo: string;
  /** A seleção depois da troca: o texto, sem as marcas. */
  selecao: readonly [number, number];
}

/** Quantos `sinal` seguidos há a partir de `de`, andando no sentido `passo`. */
function sequencia(texto: string, de: number, passo: 1 | -1, sinal: string): number {
  let n = 0;
  for (let i = de; texto[i] === sinal; i += passo) n += 1;
  return n;
}

/** `***x***` é negrito e itálico: um asterisco é itálico, dois são negrito, três são os dois. */
function temMarca(sinais: number, marca: Marca): boolean {
  if (marca === "**") return sinais >= 2;
  return marca === "*" ? sinais === 1 || sinais >= 3 : sinais === 1;
}

/** Cada linha com texto ganha (ou perde) a marca: ela não atravessa quebra de linha. */
function alternarPorLinha(trecho: string, marca: Marca): string {
  const linhas = trecho.split("\n").map((linha) => {
    const miolo = linha.trim();
    const recuo = linha.length - linha.trimStart().length;
    return { antes: linha.slice(0, recuo), miolo, depois: linha.slice(recuo + miolo.length) };
  });
  const marcada = (miolo: string) => {
    const sinais = Math.min(sequencia(miolo, 0, 1, marca[0]!), sequencia(miolo, miolo.length - 1, -1, marca[0]!));
    return miolo.length > sinais * 2 && temMarca(sinais, marca);
  };
  const tirar = linhas.every(({ miolo }) => miolo === "" || marcada(miolo));
  return linhas
    .map(({ antes, miolo, depois }) => {
      if (miolo === "" || marcada(miolo) !== tirar) return antes + miolo + depois;
      const novo = tirar ? miolo.slice(marca.length, -marca.length) : marca + miolo + marca;
      return antes + novo + depois;
    })
    .join("\n");
}

/** Várias linhas de código são um bloco, não uma crase por linha. */
function alternarBloco(texto: string, inicio: number, fim: number): TrocaDeMarca {
  const cerca = "```";
  const dentro = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(texto.slice(inicio, fim));
  if (dentro) {
    const miolo = dentro[1]!;
    return { inicio, fim, novo: miolo, selecao: [inicio, inicio + miolo.length] };
  }
  const antes = inicio > 0 && texto[inicio - 1] !== "\n" ? `\n${cerca}\n` : `${cerca}\n`;
  const depois = fim < texto.length && texto[fim] !== "\n" ? `\n${cerca}\n` : `\n${cerca}`;
  const trecho = texto.slice(inicio, fim);
  const comeco = inicio + antes.length;
  return {
    inicio,
    fim,
    novo: antes + trecho + depois,
    selecao: [comeco, comeco + trecho.length],
  };
}

/**
 * Aplica a marca à seleção, ou a tira quando já está lá. A seleção fica no texto, para a segunda
 * marca não precisar selecionar de novo. Sem seleção, abre o par com o cursor no meio; no fim de
 * um par, o mesmo comando sai dele.
 */
export function alternarMarca(
  texto: string,
  inicio: number,
  fim: number,
  marca: Marca,
): TrocaDeMarca {
  const sinal = marca[0]!;
  const n = marca.length;

  if (inicio === fim) {
    const abertos = sequencia(texto, inicio - 1, -1, sinal);
    const fechados = sequencia(texto, inicio, 1, sinal);
    if (temMarca(Math.min(abertos, fechados), marca)) {
      return { inicio: inicio - n, fim: fim + n, novo: "", selecao: [inicio - n, inicio - n] };
    }
    const linha = texto.slice(texto.lastIndexOf("\n", inicio - 1) + 1, inicio);
    if (abertos === 0 && temMarca(fechados, marca) && linha.includes(marca)) {
      return { inicio, fim, novo: "", selecao: [inicio + n, inicio + n] };
    }
    return { inicio, fim, novo: marca + marca, selecao: [inicio + n, inicio + n] };
  }

  // `** texto **` não é negrito: o espaço das pontas fica para fora.
  let a = inicio;
  let b = fim;
  while (a < b && /\s/.test(texto[a]!)) a += 1;
  while (b > a && /\s/.test(texto[b - 1]!)) b -= 1;
  if (a === b) return { inicio, fim, novo: texto.slice(inicio, fim), selecao: [inicio, fim] };

  const trecho = texto.slice(a, b);
  if (trecho.includes("\n")) {
    if (marca === "`") return alternarBloco(texto, a, b);
    const novo = alternarPorLinha(trecho, marca);
    return { inicio: a, fim: b, novo, selecao: [a, a + novo.length] };
  }

  const fora = Math.min(sequencia(texto, a - 1, -1, sinal), sequencia(texto, b, 1, sinal));
  if (temMarca(fora, marca)) {
    return { inicio: a - n, fim: b + n, novo: trecho, selecao: [a - n, b - n] };
  }
  const dentro = Math.min(sequencia(trecho, 0, 1, sinal), sequencia(trecho, trecho.length - 1, -1, sinal));
  if (trecho.length > dentro * 2 && temMarca(dentro, marca)) {
    const miolo = trecho.slice(n, -n);
    return { inicio: a, fim: b, novo: miolo, selecao: [a, a + miolo.length] };
  }
  return { inicio: a, fim: b, novo: marca + trecho + marca, selecao: [a + n, b + n] };
}

/** `alternarMarca` no campo, com a seleção de volta no texto. */
export function aplicarMarca(el: HTMLTextAreaElement, marca: Marca): void {
  const { inicio, fim, novo, selecao } = alternarMarca(
    el.value,
    el.selectionStart,
    el.selectionEnd,
    marca,
  );
  if (el.value.slice(inicio, fim) !== novo) trocarTrecho(el, inicio, fim, novo);
  el.focus();
  el.setSelectionRange(selecao[0], selecao[1]);
}
