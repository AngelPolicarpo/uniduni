// §17.2 (emenda de 2026-12-01, B29) e §25.5 (U-21, B81) — de onde vem a configuração de
// rede que a pessoa precisa ver.
//
// **O STUN de terceiro tem três origens, e esta é a ordem.**
//
//   1. **Ambiente.** `P2P_STUN_SERVERS` definida vence tudo, inclusive vazia (guarda 2 de
//      §17.2). É a superfície de quem opera a máquina e a única que escolhe QUAL servidor:
//      §25.5 proíbe ler valor de rede sensível de arquivo, e uma lista editável guardada no
//      aparelho seria exatamente isso.
//   2. **A pessoa.** A chave da aba Rede grava `local_device_pref.thirdPartyStun` (§6.15).
//      Ela só liga ou desliga o servidor do default — não aponta para servidor nenhum. Por
//      isso não reabre a `T-22`: adulterar a preferência só produz o default ou o silêncio.
//   3. **Default.** O servidor público de `DEFAULT_CONFIG`, ligado (emenda de 2026-08-25).
//
// **Por que a lista é lida a cada uso, e não congelada no boot.** A chave vale a partir da
// próxima chamada, sem reiniciar o app. Quem consome — `MediaHost.iceServers()`, a porta de
// relay, a sonda de `diag.run` — chama isto na hora; a chamada em andamento não muda, porque
// a `RTCPeerConnection` dela já recebeu a lista.

import { DEFAULT_CONFIG, stunServersDoAmbiente } from '../l0/config/index.ts';

/** A chave em `local_device_pref` (§6.15). `'0'` desliga, `'1'` liga; ausente = default. */
export const PREF_STUN_DE_TERCEIRO = 'thirdPartyStun';

export type OrigemDoStun = 'default' | 'user' | 'env';

export type StunDeTerceiros = {
  /** Se a lista é consultada. Desligado, nenhum servidor de fora é contatado. */
  readonly enabled: boolean;
  /**
   * A lista CONFIGURADA — a que seria consultada ligada. Continua preenchida com a chave
   * desligada porque a tela precisa nomear quem deixou de ser contatado; quem consome a
   * rede usa `consultados()`, nunca este campo sozinho.
   */
  readonly servers: readonly string[];
  readonly source: OrigemDoStun;
};

export function stunDeTerceiros(pref: (chave: string) => string | null): StunDeTerceiros {
  const doAmbiente = stunServersDoAmbiente();
  if (doAmbiente !== undefined) return { enabled: doAmbiente.length > 0, servers: doAmbiente, source: 'env' };
  const escolha = pref(PREF_STUN_DE_TERCEIRO);
  if (escolha === '0' || escolha === '1') {
    return { enabled: escolha === '1', servers: DEFAULT_CONFIG.stunServers, source: 'user' };
  }
  return { enabled: true, servers: DEFAULT_CONFIG.stunServers, source: 'default' };
}

/** O que a rede de fato contata: a lista configurada se ligada, nada se desligada. */
export function consultados(e: StunDeTerceiros): readonly string[] {
  return e.enabled ? e.servers : [];
}

/**
 * §25.5 — as chaves de rede sensíveis, na ordem em que a tela as lista. `P2P_DATA_DIR` e
 * `P2P_BOOTSTRAP` só o shell sabe julgar (é ele quem lê o bootstrap e quem sabe se a raiz
 * de dados veio de `--user-data-dir`); `P2P_STUN_SERVERS` é daqui.
 */
export const CHAVES_DE_REDE = ['P2P_BOOTSTRAP', 'P2P_STUN_SERVERS', 'P2P_DATA_DIR'] as const;
export type ChaveDeRede = (typeof CHAVES_DE_REDE)[number];

/**
 * U-21 — o que está fora do default por **ambiente ou flag**. A escolha feita na própria
 * tela não entra: ela está desenhada ao lado do indicador, e o indicador existe para o que a
 * pessoa não vê (`T-22`: configuração sem integridade, que se não dá para impedir tem que
 * ficar visível).
 *
 * "Fora do default" é o VALOR EFETIVO diferente do default, não a variável definida: um
 * `P2P_STUN_SERVERS` igual ao default não muda nada e não acende nada.
 */
export function redeForaDoPadrao(doShell: readonly string[]): readonly ChaveDeRede[] {
  const fora = new Set<string>(doShell);
  const doAmbiente = stunServersDoAmbiente();
  if (doAmbiente !== undefined && !mesmaLista(doAmbiente, DEFAULT_CONFIG.stunServers)) fora.add('P2P_STUN_SERVERS');
  return CHAVES_DE_REDE.filter((k) => fora.has(k));
}

function mesmaLista(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x.toLowerCase() === b[i]!.toLowerCase());
}
