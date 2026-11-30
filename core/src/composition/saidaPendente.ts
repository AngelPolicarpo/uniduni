// §11.1 (emenda de 2026-11-30, B72) — a saída que ainda não chegou ao host.
//
// Sair de uma comunidade tem efeito local imediato, e o `member.leave` é enfileirado para os
// demais verem a saída (L-22). O defeito que isto fecha: o mesmo passo fechava a comunidade —
// rede desligada, fila fora do laço de envio — e o boot não reabre comunidade deixada. O
// `member.leave` ficava `queued` para sempre, e ninguém via a saída, nem com o host online.
//
// Agora quem saiu fica "saindo": a comunidade continua aberta em segundo plano, fora do
// recorte de escrita da pessoa, até a réplica ver a **própria** saída projetada. É a réplica,
// e não o ACK do host, que encerra: o mesmo critério de observação de §11.6, e o único que
// sobrevive a um restart no meio da entrega.
//
// Duas situações mantêm a saída pendente por mais tempo, e as duas são as que L-22 declara:
// o host offline (entrega quando ele voltar) e o aplicativo desatualizado para aquela
// comunidade (§16.3 marca `incompatible`, que é pegajoso até o processo novo; o binário
// atualizado reabre a comunidade e sela um `member.leave` NOVO, na versão que o host aceita).

import { KINDS, OP_VERSION, decodeEnvelope, decodeOp } from '../l1/opCodec/index.ts';
import type { OutboxRow } from '../l0/manifest/index.ts';

/** Estados da fila em que a op ainda pode chegar ao host (§11.3). */
const VIVOS: ReadonlySet<string> = new Set(['queued', 'sending', 'awaiting-confirmation', 'failed']);

/** O `member.leave` desta comunidade ainda pode ser entregue — não há o que enfileirar. */
export function temSaidaViva(linhas: readonly OutboxRow[]): boolean {
  return linhas.some((l) => l.kind === KINDS['member.leave'] && VIVOS.has(l.state));
}

/**
 * A versão de protocolo com que o envelope foi selado, ou `null` se ele nem decodifica. É o
 * que separa da fila o que um binário anterior assinou: o host recusa versão diferente da
 * dele com `E_VERSION_UNSUPPORTED`, e essa recusa marca a comunidade `incompatible` (§16.3)
 * — o aplicativo recém-atualizado ficaria somente-leitura por causa de uma op velha.
 */
export function versaoDoEnvelope(envelope: Buffer): number | null {
  const env = decodeEnvelope(envelope);
  if (env === null) return null;
  return decodeOp(env.op)?.v ?? null;
}

export function seladoPorOutraVersao(envelope: Buffer): boolean {
  return versaoDoEnvelope(envelope) !== OP_VERSION;
}

export type ComunidadeSaindo = {
  readonly communityId: string;
  /** O estado do membro local na réplica, ou `undefined` se ela ainda não o projetou. */
  readonly estadoDoMembro: string | undefined;
  readonly statusDoHost: string;
  readonly filaDaComunidade: readonly OutboxRow[];
};

/**
 * A saída já chegou, ou não há mais a quem entregá-la. Três sinais, qualquer um basta:
 *
 * - a réplica projetou a pessoa fora (`left`, ou removida no meio do caminho);
 * - o host confirmou o append do `member.leave` (`acked_seq`);
 * - o host passou a recusar a pessoa (`unauthorized`, §14.3(1)) — é o que acontece logo
 *   depois de a saída entrar no log: o host derruba a conexão de quem não é mais membro,
 *   muitas vezes antes de o ACK chegar, e a réplica não recebe mais o registro que mostraria
 *   a própria saída. Medido com dois nós: sem este sinal a saída nunca encerrava.
 *
 * Membro ainda não projetado (`undefined`) não conta: é a réplica de quem saiu logo depois de
 * entrar, e a própria entrada ainda vai chegar — encerrar ali perderia a saída.
 */
export function saidaConcluida(c: ComunidadeSaindo): boolean {
  if (c.estadoDoMembro !== undefined && c.estadoDoMembro !== 'active') return true;
  if (c.statusDoHost === 'unauthorized') return true;
  return c.filaDaComunidade.some((l) => l.kind === KINDS['member.leave'] && l.acked_seq !== null);
}

/**
 * Um giro, para cada comunidade em saída: encerra a que já terminou e enfileira o
 * `member.leave` da que está com host acessível e sem saída viva na fila.
 */
export function girarSaidas(
  comunidades: readonly ComunidadeSaindo[],
  acoes: { encerrar(communityId: string): void; enfileirar(communityId: string): void },
): void {
  for (const c of comunidades) {
    if (saidaConcluida(c)) {
      acoes.encerrar(c.communityId);
      continue;
    }
    if (c.statusDoHost !== 'online') continue;
    if (temSaidaViva(c.filaDaComunidade)) continue;
    acoes.enfileirar(c.communityId);
  }
}
