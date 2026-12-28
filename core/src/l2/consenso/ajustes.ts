// Três consertos no Hypercore 11.43.2, sem alterar o pacote. Só valem para os registros das comunidades: as
// conversas diretas contam com o comportamento original.
//
// HC-1. Ao ver duas assinaturas em conflito, ele fecha o registro em todo o app e deixa de entregá-lo, até na
//    maioria, que tem a versão certa. Aqui só corta a troca desse registro com quem tem a outra versão.
//    Quem decide o resto é a cadeia de cortes.
// HC-2. Quem assina uma versão "mais nova" do registro inteiro (`truncate`) faria todos apagarem a antiga, em
//    silêncio. Ninguém encurta o próprio registro: isso é sempre recusado.
// HC-3. Quem está atrás num registro que não cresce mais pode nunca receber o fim dele.
import type Hypercore from 'hypercore';
import Core from 'hypercore/lib/core.js';
import Replicator from 'hypercore/lib/replicator.js';

/** Quem mede pode trocar esta função para contar. */
export const ajuste: { avisa(qual: 'duas versões' | 'tentou encurtar'): void } = { avisa: () => {} };

/** Os registros de comunidade abertos agora, e quem os troca com os vizinhos. */
const deComunidade = new WeakSet<object>();

/** Abre um registro de comunidade. Nenhum vizinho pode ser ligado a ele antes. */
export async function abreRegistro(core: Hypercore): Promise<void> {
  ajustaHypercore();
  await core.ready();
  deComunidade.add(core.core);
  deComunidade.add(core.core.replicator);
}

let ligado = false;
function ajustaHypercore(): void {
  if (ligado) return;
  ligado = true;
  const P = Core.prototype;
  const [confere, conflito] = [P.checkConflict, P._onconflict];
  P._onconflict = async function (...x: unknown[]): Promise<void> { if (!deComunidade.has(this)) return conflito.apply(this, x); };
  P.checkConflict = async function (prova: unknown, de: any): Promise<boolean> {
    if (!deComunidade.has(this)) return confere.call(this, prova, de);
    const antes = this.header.frozen;
    const r = await confere.call(this, prova, de);
    if (!antes && this.header.frozen) {
      this.header.frozen = false;
      await this.state.mutex.lock();
      try {
        const tx = this.state.createWriteBatch();
        tx.setAuth({ key: this.header.key, discoveryKey: this.discoveryKey, manifest: this.header.manifest, keyPair: this.header.keyPair, frozen: false });
        await this.state.flush();
      } finally { this.state.mutex.unlock(); }
      ajuste.avisa('duas versões');
      // Manda a prova ao outro lado e fecha só este canal.
      if (de?.channel && !de.channel.closed) await de._onconflict();
    }
    return r;
  };
  const R = Replicator.prototype;
  const [reorg, chegou] = [R._onreorgdata, R.onhave];
  R._onreorgdata = async function (de: any, req: unknown, ...x: unknown[]): Promise<void> {
    if (!deComunidade.has(this)) return reorg.call(this, de, req, ...x);
    ajuste.avisa('tentou encurtar');
    de.paused = true;
    if (req) this._onnodata(de, req, 0);
  };
  // Ao receber um registro, o Hypercore só refaz a conta "já consigo atualizar este vizinho?" para quem
  // mandou, e não para os outros. Num registro que ainda cresce, a próxima gravação refaz a conta de todos;
  // num aposentado, que não cresce mais, quem está atrás ficava para sempre sem o fim dele.
  R.onhave = function (inicio: number, quantos: number, tirou = false): void {
    chegou.call(this, inicio, quantos, tirou);
    if (!tirou && deComunidade.has(this)) for (const p of this.peers) if (p._shouldUpdateCanUpgrade() === true) p._updateCanUpgradeAndSync(true);
  };
}
