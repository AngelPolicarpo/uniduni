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

/**
 * §3.6 (emenda de 2026-12-08) — a conta que o núcleo abre, `--conta=<id>`. Não é superfície
 * de configuração e **não acende U-21**: trocar de conta não é mover a raiz de dados, que
 * continua em `P2P_DATA_DIR`. Sem o argumento o núcleo abre `padrao`, que é o que mantém os
 * harnesses que sobem só o núcleo funcionando sem mudança.
 */
export const ARG_CONTA = '--conta';

export function argumentosDoNucleo(raizMovida: boolean, conta?: string): string[] {
  return [...(raizMovida ? [ARG_RAIZ_FORA_DO_PADRAO] : []), ...(conta !== undefined ? [`${ARG_CONTA}=${conta}`] : [])];
}

/**
 * O `id` que veio em `--conta`, ou `padrao` sem o argumento. Valor que não passa na regra de
 * §3.6 volta como está, para que o núcleo o RECUSE (`blocked`, `E_VALIDATION`) em vez de cair
 * numa conta por fallback; dois `--conta` também são recusa.
 */
export function contaDosArgumentos(argv: readonly string[]): string {
  const prefixo = `${ARG_CONTA}=`;
  const achados = argv.filter((a) => a === ARG_CONTA || a.startsWith(prefixo));
  if (achados.length === 0) return 'padrao';
  if (achados.length > 1) return '';
  return achados[0]!.slice(prefixo.length);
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
