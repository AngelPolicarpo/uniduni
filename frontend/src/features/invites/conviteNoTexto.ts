import { normalizeInviteCode } from "../../mocks/dataset";

const GRUPO = "[0-9a-z]{4}";
/** Seis grupos de quatro; os dois últimos, que dizem de qual comunidade é, podem faltar. */
const CODIGO = `${GRUPO}(?:-?${GRUPO}){3}(?:(?:-?${GRUPO}){2})?`;

/** Do mais certo ao menos: depois de `join/` ou `invite/`, com os hífens, e a palavra solta. */
const ONDE_PROCURAR = [
  new RegExp(`(?:join|invite)/(${CODIGO})(?![0-9a-z])`, "i"),
  new RegExp(`(?<![0-9a-z-])(${GRUPO}(?:-${GRUPO}){3}(?:(?:-${GRUPO}){2})?)(?![0-9a-z-])`, "i"),
  // Com algum número: "responsabilidade" tem 16 letras e passaria por código.
  new RegExp(`(?<![0-9a-z-])(?=[a-z]*[0-9])(${GRUPO.repeat(4)}(?:${GRUPO.repeat(2)})?)(?![0-9a-z-])`, "i"),
];

/**
 * O convite dentro do que foi colado. Quem recebe o link numa conversa copia a frase inteira,
 * ou o link com um ponto ou uma barra no fim, e a gramática de §15.4 lê só o que vem depois da
 * última "/": com sobra, um convite bom era recusado como inválido.
 *
 * Sem achar nada, devolve o texto como veio. Quem recusa continua sendo o núcleo.
 */
export function conviteNoTexto(texto: string): string {
  if (normalizeInviteCode(texto) !== null) return texto;
  for (const forma of ONDE_PROCURAR) {
    const achado = forma.exec(texto)?.[1];
    if (achado !== undefined && normalizeInviteCode(achado) !== null) return achado;
  }
  return texto;
}
