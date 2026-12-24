import { normalize } from "../../lib/normalize";

/** Só letras e números, sem acento nem caixa: um emoji no nome não pode impedir ninguém de digitá-lo. */
export function nomeParaConferir(texto: string): string {
  return normalize(texto)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** O que a pessoa digita para encerrar: o nome da comunidade, ou "encerrar" se ele só tem emoji. */
export function palavraParaEncerrar(nome: string): string {
  return nomeParaConferir(nome) === "" ? "encerrar" : nome;
}
