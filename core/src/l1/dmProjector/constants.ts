// O ritmo do leitor das conversas diretas. Nada daqui muda o que se lê, só quando e quanto de cada vez; por isso não é
// constante de protocolo (§27.1) nem opção do app (§27.2).

/** Registros novos de cada lado por gravação. */
export const DM_LOTE = 64;

/** Quantos registros do fim da conversa o diário deixa desfazer, no mínimo. No máximo guarda o dobro, e então poda. */
export const DM_DIARIO = 256;

/** Até quantos registros se desfazem e refazem de uma vez. Acima disso, a conversa é relida à parte, sem travar o resto. */
export const DM_DE_UMA_VEZ = 1_024;

/** Quanto se espera por um registro que falta antes de mostrar os que viriam depois dele. */
export const DM_BURACO_MS = 1_000;

/** Algo que entra mais fundo do que isto espera a outra pessoa terminar de mandar: abrir espaço uma vez, e não a cada bloco. */
export const DM_FUNDO = 64;

/** Até quantos registros meus por ler são coisa que acabei de escrever, e não o meu lado voltando de uma cópia. */
export const DM_DE_AGORA = 16;

/** Depois de algo entrar no meio, o diário não é podado por este tempo: costuma vir mais, e para o mesmo lugar. */
export const DM_CALMA_MS = 30_000;

/** Teto de linhas de `dm_rejected_records` por conversa (§31.12). O mesmo de §10.3. */
export const DM_REJECTED_LOG_MAX = 2_000;
