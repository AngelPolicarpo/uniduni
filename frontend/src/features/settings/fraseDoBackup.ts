import { codePoints } from "../../lib/texto";

/**
 * U-01 (emenda de 2026-12-08) — o mínimo da frase secreta do backup, em **code points**.
 *
 * É regra de interface, e só da exportação: o núcleo aceita qualquer frase não vazia
 * (`backend-v2.md` §5.5 item 4), e importar não impõe mínimo — um backup antigo de frase curta
 * continua restaurável. A frase protege a semente com Argon2id, então o que ela precisa é ser
 * longa, não ter símbolo.
 */
export const FRASE_MINIMA_CP = 8;

/** U-01 — texto obrigatório: a frase não tem recuperação. */
export const TEXTO_BACKUP_SEM_RECUPERACAO =
  "Se você perder este arquivo e a frase secreta, a identidade não pode ser recuperada. Não existe conta, não existe servidor, não existe “esqueci minha senha”.";

/** U-01 / L-4 — texto obrigatório no fluxo de backup e no de restauração. */
export const TEXTO_BACKUP_DOIS_COMPUTADORES =
  "Usar a mesma identidade em dois computadores ao mesmo tempo, hospedando a mesma comunidade, corrompe a comunidade.";

/**
 * O que a tela de backup diz sobre a frase, ou `undefined` quando ela pode seguir. A ordem é a
 * de quem digita: primeiro o tamanho da frase, depois a confirmação.
 */
export function validarFraseDoBackup(
  frase: string,
  confirmacao: string,
): { campo: "frase" | "confirmacao"; mensagem: string } | undefined {
  if (codePoints(frase) < FRASE_MINIMA_CP) {
    return {
      campo: "frase",
      mensagem: `A frase precisa ter pelo menos ${FRASE_MINIMA_CP} caracteres.`,
    };
  }
  if (frase !== confirmacao) {
    return { campo: "confirmacao", mensagem: "As duas frases não são iguais." };
  }
  return undefined;
}
