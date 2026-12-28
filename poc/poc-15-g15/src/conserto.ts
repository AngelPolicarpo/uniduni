// Consertos para o Autobase 7.28.2 e o Hypercore 11.43.2, sem alterar os pacotes. Sem eles o grupo se
// divide ou para, quase sempre sem erro nenhum. Os códigos são os do REPORT.md, seção 4; o AB-3 está em
// `No.#empurra`.
//
// Ao abrir e a cada troca de guardiões, `ApplyState.catchup` recarrega a parte provisória, e em dois casos
// ela fica e é aplicada de novo por cima:
//
// AB-1. Queda. `ApplyState._flush` grava em duas etapas: a ordem (`store.flush`) e a lista do que já entrou
//    nela (`localState.flush`). Se o processo morre entre as duas, ninguém confere a diferença na volta.
// AB-2. Troca de guardiões, sem queda nenhuma. `catchup` pode desistir no meio ("Node must exist for
//    catchup") e devolver `false`; `_reboot` e o avanço rápido ignoram essa resposta.
//
// O conserto dos dois é o caminho que o Autobase já tem para quando os guardiões mudam (`indexersUpdated`):
// descartar a parte provisória e refazê-la do último ponto confirmado. Nada se perde, porque os registros de
// cada pessoa continuam no disco e voltam a entrar.
//
// Recomeço (`host.fork`), que o Autobase quase não exercita:
//
// AB-4. `finalize` anota como ponto de partida até onde ESTE computador tinha contado, e não até onde o
//    recomeço vale. Quem estava à frente procura registros que a ordem nova não tem e para.
// AB-5. `SystemView.fork` apaga a última lista antes de gravar a nova. Logo depois de uma troca ela está no
//    começo fixo da ordem, que não pode ser encurtado: o app de todos fecha, de novo a cada abertura.
// AB-6. Os provisórios da ordem antiga ficam. Um que caia entre o ponto antigo e o novo deixa a conta de
//    confirmados um passo atrás para sempre.
// AB-8. Morrer no meio: a lista de chaves de cifra não volta ao ponto do recomeço, e a ordem daquele
//    computador ganha outra identidade.
// AB-9. `finalize` grava em disco a identidade antiga com o tamanho novo. Quem morre antes da gravação
//    seguinte não abre mais.
// AB-11. Quem estava fora pode ter confirmado além do ponto; ler além do fim mata o Autobase em silêncio.
// AB-12. Um registro próprio gravado no mesmo passo leva a assinatura da ordem que acabou de ser cortada, e
//    a gravação espera para sempre.
//
// Troca de guardiões:
//
// AB-7. Quem morre logo depois refaz, ao abrir, uma troca já terminada, e espera por blocos que não existem.
// AB-10. A troca liga a ordem nova à lista de cifra anterior, e não à que acabou de criar. Quem reabre o app
//    entre duas trocas vai para outra ordem na segunda. Não precisa de queda.
//
// No Hypercore:
//
// HC-1. Ao ver duas assinaturas em conflito, ele fecha o registro em todo o app e deixa de entregá-lo, até na
//    maioria, que tem a versão certa. Aqui só corta a troca desse registro com quem tem a outra versão.
//    Quem decide o resto é `computador.ts`.
// HC-2. Quem assina uma versão "mais nova" do registro inteiro (`truncate`) faria todos apagarem a antiga, em
//    silêncio. O Autobase nunca encurta o registro de ninguém: isso é sempre recusado.
// HC-3. Quem está atrás num registro que não cresce mais pode nunca receber o fim dele.
import Autobase from 'autobase';
import ApplyState from 'autobase/lib/apply-state.js';
import Fork from 'autobase/lib/fork.js';
import SystemView from 'autobase/lib/system.js';
import Core from 'hypercore/lib/core.js';
import Replicator from 'hypercore/lib/replicator.js';

/** Quem mede pode trocar esta função para contar os consertos. */
export const conserto: { avisa(qual: Conserto): void } = { avisa: () => {} };

function ajustaHypercore(): void {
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
      conserto.avisa('duas versões');
      // Manda a prova ao outro lado e fecha só este canal.
      if (de?.channel && !de.channel.closed) await de._onconflict();
    }
    return r;
  };
  (Replicator as any).prototype._onreorgdata = async function (de: any, req: unknown): Promise<void> {
    conserto.avisa('tentou encurtar');
    de.paused = true;
    if (req) this._onnodata(de, req, 0);
  };
  // Ao receber um registro, o Hypercore só refaz a conta "já consigo atualizar este vizinho?" para quem
  // mandou, e não para os outros. Num registro que ainda cresce, a próxima gravação refaz a conta de todos;
  // num aposentado, que não cresce mais, quem está atrás ficava para sempre sem o fim dele.
  const chegou = (Replicator as any).prototype.onhave;
  (Replicator as any).prototype.onhave = function (inicio: number, quantos: number, tirou = false): void {
    chegou.call(this, inicio, quantos, tirou);
    if (tirou || process.env['G15_SEM_AVISO'] !== undefined) return;
    for (const p of this.peers) if (p._shouldUpdateCanUpgrade() === true) p._updateCanUpgradeAndSync(true);
  };
}

let ligado = false;
const finaliza = (ApplyState as any).prototype.finalize;
const original = (ApplyState as any).prototype.catchup;

/** O que foi consertado: 'sobravam' ou 'faltavam' registros na ordem ao abrir, ou 'desistiu'. */
export type Conserto = 'sobravam' | 'faltavam' | 'desistiu' | 'duas versões' | 'tentou encurtar' | 'recomeço no começo fixo' | 'recomeço com atrasado' | 'troca já feita' | 'sobra de recomeço interrompido' | 'tinha confirmado além do recomeço';

export function ligaConserto(): void {
  if (ligado) return;
  ligado = true;
  ajustaHypercore();
  // A ordem recomeçada pode ficar maior que a antiga: o ponto de partida é o tamanho dela.
  const sobe = (Fork as any).prototype._upgrade;
  (Fork as any).prototype._upgrade = async function (): Promise<void> {
    await sobe.call(this);
    this.state.pendingFork.novo = this.system.core.length;
    // Quem estava ausente pode ter confirmado, na ordem antiga, além do ponto do recomeço. A ordem acaba de
    // ser encurtada até ele, e ler além do fim mata o Autobase em silêncio.
    if (this.state.systemView.indexedLength > this.length && process.env['G15_SEM_MARCA'] === undefined) { conserto.avisa('tinha confirmado além do recomeço'); this.state.systemView.indexedLength = this.length; }
  };
  // Se o programa morre no meio de um recomeço, ele é refeito ao abrir. Todas as listas internas voltam ao
  // ponto, menos a de cifra: ela ficaria com a entrada da primeira tentativa, a identidade da ordem nova
  // sairia diferente da dos outros, e o grupo se dividiria com o mesmo conteúdo dos dois lados.
  const pega = (Fork as any).prototype._get;
  (Fork as any).prototype._get = async function (nome: string, tamanho: number): Promise<any> {
    const core = await pega.call(this, nome, tamanho);
    if (nome !== '_encryption' || tamanho !== -1) return core;
    await Promise.all([core.ready(), this.system.ready()]);
    if (core.length > this.system.encryptionLength) { conserto.avisa('sobra de recomeço interrompido'); await core.truncate(this.system.encryptionLength); }
    return core;
  };
  // E é dela que sai a lista de quem conta os votos daí em diante. Lida no ponto antigo, viria a lista
  // velha, e o grupo só voltaria a confirmar com um segundo recomeço.
  const contados = (ApplyState as any).prototype.getIndexedSystem;
  (ApplyState as any).prototype.getIndexedSystem = async function (): Promise<unknown> {
    if (this.pendingFork?.novo === undefined) return contados.call(this);
    const sys = await this.system.checkout(this.pendingFork.novo);
    await sys.ready();
    return sys;
  };
  const recomeca = (SystemView as any).prototype.fork;
  (SystemView as any).prototype.fork = async function (...a: unknown[]): Promise<unknown> {
    const core = this.core;
    const fixo = core.manifest?.prologue?.length ?? 0;
    const encurta = core.truncate;
    core.truncate = async (n: number, f: number): Promise<void> => { if (n < fixo) conserto.avisa('recomeço no começo fixo'); else await encurta.call(core, n, f); };
    try { return await recomeca.apply(this, a); } finally { delete core.truncate; }
  };
  /**
   * O que fica em disco depois de um recomeço. O Autobase grava a identidade antiga com o tamanho novo, e
   * quem morre antes da gravação seguinte reabre com as duas misturadas. Os provisórios da ordem antiga
   * também saem: tudo depois do ponto é relido na nova. Um de antes do ponto faria a próxima reordenação
   * voltar atrás dele, e um que caia entre o ponto antigo e o novo deixaria a conta de confirmados um passo
   * atrás para sempre.
   */
  const comoNova = async (st: any, faz: () => Promise<void>): Promise<void> => {
    const estado = st.localState;
    const anota = estado.setBootRecord;
    const ponto: number = st.pendingFork.novo;
    const nova: Buffer = st.base._viewStore.getViewByName('_system').getNextKey() ?? st.key;
    estado.setBootRecord = (r: object): void => { anota.call(estado, { ...r, key: nova, systemLength: ponto, indexersUpdated: true }); };
    if (st.updates.some((u: { systemLength: number }) => u.systemLength < ponto)) conserto.avisa('recomeço com atrasado');
    for (const u of st.updates) estado.deleteUpdate(u);
    st.updates = [];
    try { await faz(); } finally { delete estado.setBootRecord; }
  };
  (ApplyState as any).prototype.finalize = async function (key: Buffer): Promise<void> {
    if (this.pendingFork?.novo === undefined) return finaliza.call(this, key);
    await comoNova(this, () => finaliza.call(this, key));
    this.base.recomecou?.();
  };
  const despeja = (ApplyState as any).prototype._flush;
  (ApplyState as any).prototype._flush = async function (locais: unknown): Promise<void> {
    if (this.pendingFork?.novo === undefined) return despeja.call(this, locais);
    // Os registros que iam ser gravados junto não levam assinatura: seria da ordem antiga, que acabou de ser
    // cortada, e o Autobase esperaria para sempre pelos blocos que faltam.
    const assinava = this.localIndexer;
    this.localIndexer = false;
    try { await comoNova(this, () => despeja.call(this, locais)); } finally { this.localIndexer = assinava; }
  };
  // Ao trocar guardiões depois de um recomeço, o Autobase anota na ordem nova a lista de cifra anterior, e
  // não a que acabou de criar. Quem fecha e reabre o app parte da anotada, uma troca atrás de quem ficou
  // aberto. Na troca seguinte as identidades saem diferentes e o grupo se divide, sem queda e sem erro.
  const migraVista = (Autobase as any).prototype._migrateView;
  (Autobase as any).prototype._migrateView = async function (...a: any[]): Promise<unknown> {
    if (a[2] === '_system' && a[6] !== null && process.env['G15_SEM_CIFRA'] === undefined) a[6] = [this._viewStore.getViewByName('_encryption').getNextKey() ?? a[6][0]];
    return migraVista.apply(this, a);
  };
  // Morreu logo depois de uma troca de guardiões: ao abrir, o Autobase compara a ordem nova com a lista
  // provisória. Se ela é outra, repete a troca que já terminou, e espera para sempre por blocos que não
  // existem mais. Quem manda é a lista no ponto confirmado, a mesma que a troca usa.
  const migra = (ApplyState as any).prototype.shouldMigrate;
  (ApplyState as any).prototype.shouldMigrate = async function (): Promise<boolean> {
    const quer: boolean = await migra.call(this);
    const donos = this.system.core.manifest?.signers;
    if (!quer || this.fastForwarding || donos === undefined) return quer;
    const { indexers } = await this.system.getIndexedInfo(this.indexedLength);
    const deles = await this.store.getIndexerManifests(indexers);
    if (indexers.length !== donos.length || deles.length !== donos.length || donos.some((d: any, i: number) => !deles[i].signers[0].publicKey.equals(d.publicKey))) return true;
    conserto.avisa('troca já feita');
    return false;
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
