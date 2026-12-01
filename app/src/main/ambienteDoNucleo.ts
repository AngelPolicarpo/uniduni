/**
 * O ambiente e os argumentos com que o main sobe o núcleo (§3.1). Sem `electron` de
 * propósito: o `smoke:rede` compõe o filho com ESTAS funções, e o que ele mede é a fronteira
 * main → `utilityProcess`, que só um Electron de verdade revela.
 */

/**
 * §25.5/U-21 — a raiz de dados saiu do default. No app ela é SEMPRE o `userData` do Electron
 * (`ambienteDoNucleo`), e o que a move é a flag `--user-data-dir`, que o Electron respeita.
 * Só o main vê a própria linha de comando, então é ele quem diz ao núcleo — por argumento do
 * `fork`, que não é superfície de configuração de ninguém além deste par main↔utility.
 */
export const ARG_RAIZ_FORA_DO_PADRAO = '--raiz-de-dados-fora-do-padrao';

export function argumentosDoNucleo(raizMovida: boolean): string[] {
  return raizMovida ? [ARG_RAIZ_FORA_DO_PADRAO] : [];
}

/**
 * `P2P_DATA_DIR` é sempre o `userData` do app. `P2P_CORE_DIST` é botão de desenvolvimento
 * (§27.2, "só fora do pacote"): no pacote, o núcleo é sempre o que veio nele, e uma variável
 * de ambiente não pode trocá-lo por outro código.
 *
 * **Variável vazia não atravessa o `utilityProcess`.** Medido no Electron 43: `{X: ''}` no
 * `env` do `fork` chega ao filho como variável inexistente. Para quase tudo isso é
 * indiferente; para `P2P_STUN_SERVERS` é a guarda 2 de §17.2 — "definida e vazia" é o
 * desligamento explícito do STUN de terceiro, e no caminho ela virava "não definida", que
 * liga o default. Desde a emenda de 2026-08-25 o desligamento documentado não desligava nada
 * no app empacotado. A vírgula é uma lista sem servidor nenhum: o parser do núcleo a lê como
 * vazia e a resolução continua vendo "definida".
 */
export function ambienteDoNucleo(base: NodeJS.ProcessEnv, userData: string, empacotado: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, P2P_DATA_DIR: userData };
  if (empacotado) delete env.P2P_CORE_DIST;
  if (env.P2P_STUN_SERVERS === '') env.P2P_STUN_SERVERS = ',';
  return env;
}
