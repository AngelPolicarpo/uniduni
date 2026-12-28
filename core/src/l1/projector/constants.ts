// O ritmo do `projector`. Nada aqui muda o resultado, só o trabalho.

/** Registros confirmados entre um ponto salvo e o seguinte (§10.6). É também o quanto o diário de desfazer cresce. */
export const PONTO_A_CADA = 256;
/** A partir de quantos confirmados de uma vez vale gravar direto, sem diário, e salvar um ponto no fim. */
export const DIRETO = 64;
/** Sem nada novo por este tempo, o que já se confirmou vira ponto salvo. */
export const PONTO_PARADO_MS = 30_000;
/** Teto de linhas de `rejected_records` por comunidade (§10.3). */
export const REJECTED_LOG_MAX = 2_000;
