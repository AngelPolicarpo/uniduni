// Consertos para o Autobase 7.28.2. Sem eles, a ordem comum pode ficar com registros repetidos,
// diferentes em cada computador e até na parte confirmada: a comunidade se divide para sempre.
//
// Ao abrir e a cada troca de guardiões, `ApplyState.catchup` recarrega a parte provisória. São dois
// defeitos, com o mesmo resultado (a parte provisória fica e é aplicada de novo por cima):
//
// 1. Queda (achado do c2). `ApplyState._flush` grava em duas etapas: a ordem (`store.flush`) e a
//    lista do que já entrou nela (`localState.flush`). Se o processo morre entre as duas, na volta
//    uma não bate com a outra, e ninguém confere.
// 2. Troca de guardiões (achado do c1, sem queda nenhuma). `catchup` pode desistir no meio ("Node
//    must exist for catchup") e devolver `false`, antes de encurtar a parte provisória. `_reboot` e
//    o avanço rápido ignoram essa resposta.
//
// O conserto dos dois é o caminho que o Autobase já tem para quando os guardiões mudam (`indexersUpdated`):
// descartar a parte provisória e refazê-la do último ponto confirmado. Nada se perde, porque os
// registros de cada pessoa continuam no disco e voltam a entrar.
//
// 3. Recomeço, `host.fork` (achado do c6b). `finalize` anota como ponto de partida até onde ESTE
//    computador já tinha contado, e não até onde o recomeço vale. Quem estava à frente procura
//    registros que a ordem nova não tem ("Block is not available") e para. `getIndexedSystem` já
//    escolhe o ponto certo; aqui `finalize` passa a fazer o mesmo.
import ApplyState from 'autobase/lib/apply-state.js';

/** Quem mede pode trocar esta função para contar os consertos. */
export const conserto: { avisa(qual: Conserto): void } = { avisa: () => {} };

let ligado = false;
const finaliza = (ApplyState as any).prototype.finalize;
const original = (ApplyState as any).prototype.catchup;

/** O que foi consertado: 'sobravam' ou 'faltavam' registros na ordem ao abrir, ou 'desistiu'. */
export type Conserto = 'sobravam' | 'faltavam' | 'desistiu';

export function ligaConserto(): void {
  if (ligado) return;
  ligado = true;
  (ApplyState as any).prototype.finalize = async function (key: Buffer): Promise<void> {
    if (this.pendingFork) {
      const estado = this.localState;
      const anota = estado.setBootRecord;
      const ponto = this.pendingFork.length;
      estado.setBootRecord = (r: object): void => { anota.call(estado, { ...r, systemLength: ponto }); };
    }
    await finaliza.call(this, key);
  };
  (ApplyState as any).prototype.catchup = async function (linearizer: unknown): Promise<boolean> {
    if (!this.opened) await this.ready();
    if (this.system.heads.length > 0 && !this.indexersUpdated) {
      const lista = await this.localState.listUpdates();
      const esperado = lista.length > 0 ? lista.at(-1).systemLength : this.indexedLength;
      if (this.system.core.length !== esperado) {
        conserto.avisa(this.system.core.length > esperado ? 'sobravam' : 'faltavam');
        this.indexersUpdated = true;
      }
    }
    if (await original.call(this, linearizer)) return true;

    conserto.avisa('desistiu');
    this.updates = await this.localState.listUpdates();
    this.indexersUpdated = false;
    await this.truncate(this.indexedLength);
    await this._rollbackViews();
    while (this.updates.length > 0 && this.updates.at(-1).systemLength >= this.indexedLength) this.localState.deleteUpdate(this.updates.pop());
    await this._refreshWriters();
    return true;
  };
}
