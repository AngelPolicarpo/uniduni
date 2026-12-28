// Três consertos no Hypercore 11.43.2, sem alterar o pacote. São os mesmos da POC-15 (HC-1 a HC-3).
//
// HC-1. Ao ver duas assinaturas em conflito, ele fecha o registro em todo o app e deixa de entregá-lo, até na
//    maioria, que tem a versão certa. Aqui só corta a troca desse registro com quem tem a outra versão.
//    Quem decide o resto é a cadeia de cortes.
// HC-2. Quem assina uma versão "mais nova" do registro inteiro (`truncate`) faria todos apagarem a antiga, em
//    silêncio. Ninguém encurta o próprio registro: isso é sempre recusado.
// HC-3. Quem está atrás num registro que não cresce mais pode nunca receber o fim dele.
import Core from 'hypercore/lib/core.js';
import Replicator from 'hypercore/lib/replicator.js';

/** Quem mede pode trocar esta função para contar. */
export const ajuste: { avisa(qual: 'duas versões' | 'tentou encurtar'): void } = { avisa: () => {} };

let ligado = false;
export function ajustaHypercore(): void {
  if (ligado) return;
  ligado = true;
  const P = (Core as any).prototype;
  const confere = P.checkConflict;
  P._onconflict = async function (): Promise<void> {};
  P.checkConflict = async function (prova: unknown, de: any): Promise<boolean> {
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
  (Replicator as any).prototype._onreorgdata = async function (de: any, req: unknown): Promise<void> {
    ajuste.avisa('tentou encurtar');
    de.paused = true;
    if (req) this._onnodata(de, req, 0);
  };
  // Ao receber um registro, o Hypercore só refaz a conta "já consigo atualizar este vizinho?" para quem
  // mandou, e não para os outros. Num registro que ainda cresce, a próxima gravação refaz a conta de todos;
  // num aposentado, que não cresce mais, quem está atrás ficava para sempre sem o fim dele.
  const chegou = (Replicator as any).prototype.onhave;
  (Replicator as any).prototype.onhave = function (inicio: number, quantos: number, tirou = false): void {
    chegou.call(this, inicio, quantos, tirou);
    if (!tirou) for (const p of this.peers) if (p._shouldUpdateCanUpgrade() === true) p._updateCanUpgradeAndSync(true);
  };
}
