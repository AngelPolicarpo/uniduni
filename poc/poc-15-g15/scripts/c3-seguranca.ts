// Critério 3 — ninguém ganha poder com ações simultâneas, e quem foi banido não volta.
//   node scripts/c3-seguranca.ts <pasta> <cenário>
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { No, assina, parDe, type Par } from '../src/no.ts';
import { ate, dorme, liga, type Fio } from '../src/rede.ts';
import { resumo } from '../src/dump.ts';
import { DIA } from '../src/guardioes.ts';
import { TAG, vinculo } from '../src/passo.ts';
import { permissionNumber, ALL_PERMISSIONS, KINDS, decodeEnvelope, decodeOp, decodePayload } from '../src/regras.ts';

const [pasta, qual] = [process.argv[2]!, process.argv[3]!];
rmSync(pasta, { recursive: true, force: true });
const resultado: Record<string, unknown> = {};
let falhou = false;
const passo_ = (x: string): void => { if (process.env['DIAG']) console.error(new Date().toISOString().slice(17, 23), x); };
const espera = (nome: string, ok: boolean, extra?: unknown): void => {
  resultado[nome] = ok ? (extra === undefined ? 'ok' : `ok (${extra})`) : `FALHOU (${extra ?? ''})`;
  if (!ok) falhou = true;
};
const abre = (nome: string, chave: Buffer | null, o: { agora?: () => number; dir?: string; par?: Par } = {}): Promise<No> =>
  // `allowBackup`: o armazenamento recusa pasta copiada; aqui interessa o que vem depois da trava.
  No.abre(new Corestore(join(pasta, o.dir ?? nome), { allowBackup: true }), { nome, chave, ack: 40, ...(o.agora ? { agora: o.agora } : {}), ...(o.par ? { par: o.par } : {}) });

type Grupo = { ana: No; nos: No[]; convite: Par; fios: Fio[] };
async function grupo(nomes: string[], relogio: Record<string, () => number> = {}): Promise<Grupo> {
  const ana = await abre('ana', null, relogio['ana'] ? { agora: relogio['ana'] } : {});
  await ana.cria();
  const convite = await ana.convida('grupo');
  const nos = [ana];
  const fios: Fio[] = [];
  for (const nome of nomes) {
    const n = await abre(nome, ana.chave, relogio[nome] ? { agora: relogio[nome]! } : {});
    for (const x of nos) fios.push(liga(x, n));
    await ana.recebe(await n.pedido(convite));
    if (!(await ate(async () => { await n.base.update(); return n.base.writable; }, 8000))) throw new Error(`${nome} não entrou`);
    nos.push(n);
  }
  for (const n of nos) await n.hora();
  await calma(nos);
  for (const n of nos) await n.hora();
  await calma(nos);
  return { ana, nos, convite, fios };
}
const iguais = async (nos: No[]): Promise<boolean> => new Set(await Promise.all(nos.map(async (n) => resumo(await n.estado())))).size === 1;
const confirmado = async (n: No): Promise<boolean> => { await n.base.update(); return n.base.view.signedLength === n.base.view.length; };
/** Todos iguais e com tudo confirmado. */
async function calma(nos: No[], ms = 8000): Promise<boolean> {
  return ate(async () => (await iguais(nos)) && (await Promise.all(nos.map(confirmado))).every(Boolean), ms, 40);
}
/**
 * Conserto para a pasta que voltou no tempo: antes de abrir o Autobase, busca nos outros o que a
 * própria pessoa já escreveu. O registro é assinado por ela, então aceitar de volta é seguro.
 */
async function recuperaProprio(dir: string, writer: string, de: No[]): Promise<{ antes: number; depois: number }> {
  const loja = new Corestore(join(pasta, dir), { allowBackup: true });
  const core = loja.get({ key: Buffer.from(writer, 'hex') });
  await core.ready();
  const antes = core.length;
  const fios = de.map((n) => { const x = loja.replicate(true); const y = n.base.replicate(false); x.on('error', () => {}); y.on('error', () => {}); x.pipe(y).pipe(x); return (): void => { x.destroy(); y.destroy(); }; });
  let quieto = 0;
  let ultimo = -1;
  await ate(async () => { quieto = core.length === ultimo ? quieto + 1 : 0; ultimo = core.length; return quieto > 10; }, 4000, 50);
  if (core.length > antes) await core.download({ start: 0, end: core.length }).done();
  const depois = core.length;
  fios.forEach((f) => f());
  await core.close(); await loja.close();
  return { antes, depois };
}
/** As mensagens de uma pessoa na ordem de `n`: envelope assinado → texto. */
async function proprias(n: No, autor: string): Promise<Map<string, string>> {
  await n.base.update();
  const r = new Map<string, string>();
  for (let i = 0; i < n.base.view.length; i++) {
    const v = (await n.base.view.get(i)) as Buffer;
    if (v[32] !== TAG.op) continue;
    const env = decodeEnvelope(v.subarray(33));
    const op = env === null ? null : decodeOp(env.op);
    if (op !== null && op.kind === KINDS['message.send'] && op.author.toString('hex') === autor) r.set(v.toString('hex', 33), decodePayload('message.send', op.payload)!.content);
  }
  return r;
}
const separa = (g: Grupo, a: No[], b: No[]): void => {
  for (const f of g.fios) if ((a.includes(f.a) && b.includes(f.b)) || (b.includes(f.a) && a.includes(f.b))) f.corta();
};
const junta = (g: Grupo, a: No[], b: No[]): void => { for (const x of a) for (const y of b) g.fios.push(liga(x, y)); };
async function cargo(g: Grupo, nome: string, perms: readonly string[], para: No[]): Promise<string> {
  const id = g.ana.idDe('role', await g.ana.faz('role.create', { name: nome, color: 1, permissions: ALL_PERMISSIONS.filter((p) => perms.includes(p)).map(permissionNumber), mentionable: false } as never));
  for (const n of para) {
    const e = await g.ana.estado();
    await g.ana.faz('member.setRoles', { targetKey: n.par.publicKey, roleIds: [...e.ds.members.get(n.id)!.roleIds, id] } as never);
  }
  await calma(g.nos);
  return id;
}
const temCargo = async (de: No, n: No, id: string): Promise<boolean> => (await de.estado()).ds.members.get(n.id)?.roleIds.has(id) === true;

const cenarios: Record<string, () => Promise<void>> = {
  async 'banem-se'() {
    const g = await grupo(['bia', 'caio', 'duda', 'eva']);
    const [, bia, caio, duda, eva] = g.nos as [No, No, No, No, No];
    // Dois cargos de moderação em pé de igualdade não se alcançam (R-4); a dona dá alcance aos dois.
    await cargo(g, 'mod', ['ban_members', 'kick_members', 'manage_roles'], [bia]);
    await cargo(g, 'mod2', ['ban_members', 'kick_members'], [caio]);
    separa(g, [bia, duda], [g.ana, caio, eva]);
    separa(g, [caio, eva], [g.ana]);
    await bia.faz('mod.ban', { targetKey: caio.par.publicKey } as never);
    await caio.faz('mod.ban', { targetKey: bia.par.publicKey } as never);
    await bia.manda('bia depois'); await caio.manda('caio depois');
    junta(g, [bia, duda], [g.ana, caio, eva]); junta(g, [caio, eva], [g.ana]);
    const ok = await calma([g.ana, duda, eva]);
    const e = await g.ana.estado();
    const b = [bia, caio].filter((n) => e.ds.members.get(n.id)?.state === 'banned').map((n) => n.nome);
    espera('todos concordam', ok);
    espera('um só foi banido', b.length === 1, b.join(' e ') || 'ninguém');
  },
  async 'rebaixado-sem-rede'() {
    const g = await grupo(['bia', 'caio', 'duda', 'eva']);
    const [, bia, caio, duda, eva] = g.nos as [No, No, No, No, No];
    const mod = await cargo(g, 'mod', ['ban_members', 'kick_members', 'manage_roles'], [bia]);
    const baixo = await cargo(g, 'baixo', ['kick_members'], []);
    separa(g, [bia], [g.ana, caio, duda, eva]);
    const semMod = [...(await g.ana.estado()).ds.members.get(bia.id)!.roleIds].filter((x) => x !== mod);
    await g.ana.faz('member.setRoles', { targetKey: bia.par.publicKey, roleIds: semMod } as never);
    espera('rebaixamento confirmado sem ela', await calma([g.ana, caio, duda, eva]));
    // Ela soube por fora e age do computador que ainda não recebeu nada.
    const deDuda = [...(await bia.estado()).ds.members.get(duda.id)!.roleIds];
    await bia.faz('member.setRoles', { targetKey: duda.par.publicKey, roleIds: [...deDuda, baixo] } as never);
    await bia.faz('mod.ban', { targetKey: caio.par.publicKey } as never);
    espera('no computador dela parece ter dado certo', await temCargo(bia, duda, baixo));
    junta(g, [bia], [g.ana, caio, duda, eva]);
    await calma(g.nos);
    espera('o cargo dado depois não vale', !(await temCargo(g.ana, duda, baixo)));
    espera('o banimento dado depois não vale', (await g.ana.estado()).ds.members.get(caio.id)?.state === 'active');
    espera('ela também vê que não valeu', !(await temCargo(bia, duda, baixo)));
  },
  async 'corrida'() {
    // O mesmo, antes de a maioria confirmar: aqui a ordem decide, e pode favorecer quem perdeu o cargo.
    const g = await grupo(['bia', 'caio', 'duda', 'eva']);
    const [, bia, caio, duda, eva] = g.nos as [No, No, No, No, No];
    const mod = await cargo(g, 'mod', ['ban_members', 'kick_members', 'manage_roles'], [bia]);
    const baixo = await cargo(g, 'baixo', ['kick_members'], []);
    separa(g, [bia, caio, duda, eva], [g.ana]);
    separa(g, [bia], [caio, duda, eva]);
    const semMod = [...(await g.ana.estado()).ds.members.get(bia.id)!.roleIds].filter((x) => x !== mod);
    await g.ana.faz('member.setRoles', { targetKey: bia.par.publicKey, roleIds: semMod } as never);
    const deDuda = [...(await bia.estado()).ds.members.get(duda.id)!.roleIds];
    await bia.faz('member.setRoles', { targetKey: duda.par.publicKey, roleIds: [...deDuda, baixo] } as never);
    junta(g, [bia, g.ana], [caio, duda, eva]); junta(g, [bia], [g.ana]);
    espera('todos concordam', await ate(() => iguais(g.nos), 8000, 40));
    // De vez em quando o Autobase dá os últimos registros por vistos sem confirmá-los, e fica assim
    // até alguém escrever qualquer coisa. O estado já é igual; falta só a confirmação.
    const sozinho = await calma(g.nos);
    resultado['a confirmação precisou de mais um registro'] = !sozinho;
    if (!sozinho) await g.ana.hora();
    espera('tudo confirmado', sozinho || (await calma(g.nos)));
    resultado['o cargo dado na corrida ficou'] = await temCargo(g.ana, duda, baixo);
    espera('ela perdeu o cargo', !(await temCargo(g.ana, bia, mod)));
  },
  async 'banido-volta'() {
    const g = await grupo(['bia', 'caio', 'duda']);
    const [, bia, caio, duda] = g.nos as [No, No, No, No];
    separa(g, [duda], [g.ana, bia, caio]);
    await g.ana.faz('mod.ban', { targetKey: duda.par.publicKey } as never);
    await calma([g.ana, bia, caio]);
    await duda.manda('escrevi sem saber');
    junta(g, [duda], [g.ana, bia, caio]);
    espera('perde a escrita', await ate(async () => { await duda.base.update(); return !duda.base.writable; }, 6000));
    espera('a mensagem não aparece', (await g.ana.estado()).ds.messages.size === 0);
    // Volta com outro computador e o convite que ainda vale, gravado por um membro amigo.
    const outro = await abre('duda', g.ana.chave, { dir: 'duda2', par: duda.par });
    g.fios.push(liga(outro, bia));
    await bia.recebe(await outro.pedido(g.convite));
    await calma([g.ana, bia, caio]);
    await outro.base.update();
    espera('não entra de novo com a mesma conta', !outro.base.writable && (await g.ana.estado()).ds.members.get(duda.id)?.state === 'banned');
  },
  async 'falsificar'() {
    const g = await grupo(['bia', 'caio']);
    const [, bia, caio] = g.nos as [No, No, No];
    const n = async (): Promise<number> => (await g.ana.estado()).ds.messages.size;
    const mau = async (b: Buffer): Promise<void> => { await bia.recebe(b); await calma(g.nos); };
    // Uma op do caio, assinada por ele, repassada pela bia fora de ordem.
    const e = await caio.estado();
    const canal = [...e.ds.channels.keys()][0]!;
    const { env } = caio.op(e, 'message.send', { channelId: canal, content: 'guardada', mentions: [] } as never, { kind: 'channel', channelId: canal });
    await mau(Buffer.concat([Buffer.from([TAG.op]), env]));
    espera('repassar op alheia não vale', (await n()) === 0);
    await caio.manda('minha');
    espera('e não atrapalha a dona da op', await ate(async () => (await n()) === 1, 4000));
    // Entrada de uma pessoa nova com o registro de outra.
    const x = parDe('intrusa');
    const p = await (await abre('intrusa', g.ana.chave, { par: x })).pedido(g.convite);
    const roubado = Buffer.concat([Buffer.from([TAG.entrada]), caio.base.local.key, assina(vinculo(g.ana.chave, caio.base.local.key), x), p.subarray(97)]);
    await mau(roubado);
    espera('entrar com o registro de outra pessoa não vale', (await g.ana.estado()).ds.members.get(x.publicKey.toString('hex')) === undefined);
    const falso = Buffer.from(p); falso[40] = falso[40]! ^ 1;
    await mau(falso);
    espera('vínculo falso não vale', (await g.ana.estado()).ds.members.get(x.publicKey.toString('hex')) === undefined);
    await mau(p);
    espera('o pedido verdadeiro vale', (await g.ana.estado()).ds.members.get(x.publicKey.toString('hex'))?.state === 'active');
  },
  async 'ultima-vaga'() {
    const g = await grupo(['bia', 'caio', 'duda', 'eva']);
    const [, bia, caio, duda, eva] = g.nos as [No, No, No, No, No];
    const vaga = await g.ana.convida('vaga', 1);
    await calma(g.nos);
    separa(g, [bia, duda], [g.ana, caio, eva]);
    const [x, y] = [await abre('xis', g.ana.chave), await abre('ypsilon', g.ana.chave)];
    g.fios.push(liga(x, bia), liga(y, caio));
    await Promise.all([ate(async () => { await x.base.update(); return x.base.view.length > 6; }, 5000), ate(async () => { await y.base.update(); return y.base.view.length > 6; }, 5000)]);
    await bia.recebe(await x.pedido(vaga)); await caio.recebe(await y.pedido(vaga));
    const dentro = await Promise.all([x, y].map((n) => ate(async () => { await n.base.update(); return n.base.writable; }, 5000)));
    espera('separados, os dois entram', dentro.every(Boolean));
    await x.manda('oi, xis'); await y.manda('oi, ypsilon');
    junta(g, [bia, duda], [g.ana, caio, eva]);
    espera('todos concordam', await calma(g.nos));
    const e = await g.ana.estado();
    const ficou = [x, y].filter((n) => e.ds.members.get(n.id)?.state === 'active');
    espera('fica um só', ficou.length === 1, ficou.map((n) => n.nome).join());
    const saiu = [x, y].find((n) => !ficou.includes(n))!;
    espera('quem sobrou perde a escrita', await ate(async () => { await saiu.base.update(); return !saiu.base.writable; }, 5000));
    espera('e a mensagem dele some', e.ds.messages.size === 1, `${e.ds.messages.size} mensagem`);
  },
  async 'relogio'() {
    let salto = 0;
    const g = await grupo(['bia', 'caio', 'duda', 'eva'], { bia: () => Date.now() + 3650 * DIA, caio: () => Date.now() - 3650 * DIA, eva: () => Date.now() + salto });
    const [, bia, caio, , eva] = g.nos as [No, No, No, No, No];
    for (const n of g.nos) await n.hora();
    await calma(g.nos);
    const certa = async (): Promise<number> => Math.abs((await g.ana.estado()).hora - Date.now());
    const guard = [...(await g.ana.estado()).escritores.values()].filter((p) => p.guardiaoDesde !== null).length;
    espera('dois guardiões com 10 anos de erro não mudam a hora', (await certa()) < 60_000, `${guard} guardiões, erro ${Math.round((await certa()) / 1000)} s`);
    await g.ana.faz('mod.timeout', { targetKey: eva.par.publicKey, until: (await g.ana.estado()).hora + DIA } as never);
    await calma(g.nos);
    salto = 30 * DIA;
    await eva.manda('adiantei meu relógio');
    await calma(g.nos);
    espera('silenciada não escapa adiantando o relógio', (await g.ana.estado()).ds.messages.size === 0);
    await bia.manda('do futuro'); await caio.manda('do passado');
    espera('mensagem com hora errada não se perde', await ate(async () => (await g.ana.estado()).ds.messages.size === 2, 5000));
  },
  async 'guardiao-banido'() {
    const g = await grupo(['bia', 'caio', 'duda', 'eva', 'fabi']);
    const guard = async (): Promise<string[]> => [...(await g.ana.estado()).escritores.values()].filter((p) => p.guardiaoDesde !== null).map((p) => p.identidade);
    const antes = await guard();
    const alvo = g.nos.find((n) => n !== g.ana && antes.includes(n.id))!;
    const resto = g.nos.filter((n) => n !== alvo);
    await g.ana.faz('mod.ban', { targetKey: alvo.par.publicKey } as never);
    for (const n of resto) await n.hora();
    espera('a confirmação continua', await calma(resto));
    const depois = await guard();
    espera('outra pessoa assume', depois.length === antes.length && !depois.includes(alvo.id), `${antes.length} guardiões antes, ${depois.length} depois`);
    espera('o Autobase concorda', g.ana.base.linearizer.indexers.length === depois.length);
  },
  async 'volta-no-tempo-e-ouve'() {
    // Volta no tempo, mas ouve os outros antes de escrever.
    const g = await grupo(['bia', 'caio', 'duda']);
    const [, bia, caio, duda] = g.nos as [No, No, No, No];
    await caio.manda('um');
    await calma(g.nos);
    g.fios.filter((f) => f.a === caio || f.b === caio).forEach((f) => f.corta());
    const l1 = caio.base.store; await caio.fecha(); await l1.close().catch(() => {});
    cpSync(join(pasta, 'caio'), join(pasta, 'caio-antes'), { recursive: true });
    const c1 = await abre('caio', g.ana.chave);
    for (const n of [g.ana, bia, duda]) g.fios.push(liga(c1, n));
    await c1.manda('dois'); await c1.manda('três');
    await calma([g.ana, bia, duda, c1]);
    g.fios.filter((f) => f.a === c1).forEach((f) => f.corta());
    const l2 = c1.base.store; await c1.fecha(); await l2.close().catch(() => {});
    const c2 = await abre('caio', g.ana.chave, { dir: 'caio-antes' });
    const volta = (): void => { for (const n of [g.ana, bia, duda]) g.fios.push(liga(c2, n)); };
    volta();
    passo_('ligou'); await ate(async () => (await c2.estado()).ds.messages.size === 3, 4000);
    passo_(`viu ${(await c2.estado()).ds.messages.size}, local ${c2.base.local.length}`); await c2.manda('quatro');
    passo_('mandou');
    const bons = [g.ana, bia, duda];
    await dorme(1500);
    const textos = async (n: No): Promise<number> => (await n.estado()).ds.messages.size;
    resultado['mensagens em cada um'] = (await Promise.all([...bons, c2].map(textos))).join(' ');
    espera('as quatro mensagens estão em todos', await ate(async () => (await Promise.all([...bons, c2].map(textos))).every((k) => k === 4), 5000));
    await g.ana.manda('segue');
    espera('os outros seguem iguais', await calma(bons));
    resultado['erros'] = [...bons, c2].flatMap((n) => n.erros).slice(0, 3);
  },
  async 'volta-no-tempo-e-busca'() {
    // Volta no tempo, mas busca nos outros o próprio registro antes de abrir.
    const g = await grupo(['bia', 'caio', 'duda']);
    const [, bia, caio, duda] = g.nos as [No, No, No, No];
    await caio.manda('um');
    await calma(g.nos);
    g.fios.filter((f) => f.a === caio || f.b === caio).forEach((f) => f.corta());
    const l1 = caio.base.store; await caio.fecha(); await l1.close().catch(() => {});
    cpSync(join(pasta, 'caio'), join(pasta, 'caio-antes'), { recursive: true });
    const c1 = await abre('caio', g.ana.chave);
    for (const n of [g.ana, bia, duda]) g.fios.push(liga(c1, n));
    await c1.manda('dois'); await c1.manda('três');
    await calma([g.ana, bia, duda, c1]);
    g.fios.filter((f) => f.a === c1).forEach((f) => f.corta());
    const l2 = c1.base.store; await c1.fecha(); await l2.close().catch(() => {});
    const rec = await recuperaProprio('caio-antes', c1.writer, [g.ana, bia, duda]);
    resultado['registro próprio recuperado'] = `${rec.antes} → ${rec.depois}`;
    const c2 = await abre('caio', g.ana.chave, { dir: 'caio-antes' });
    const volta = (): void => { for (const n of [g.ana, bia, duda]) g.fios.push(liga(c2, n)); };
    volta();
    passo_('ligou'); await ate(async () => (await c2.estado()).ds.messages.size === 3, 4000);
    passo_(`viu ${(await c2.estado()).ds.messages.size}, local ${c2.base.local.length}`); await c2.manda('quatro');
    passo_('mandou');
    const bons = [g.ana, bia, duda];
    await dorme(1500);
    const textos = async (n: No): Promise<number> => (await n.estado()).ds.messages.size;
    resultado['mensagens em cada um'] = (await Promise.all([...bons, c2].map(textos))).join(' ');
    espera('as quatro mensagens estão em todos', await ate(async () => (await Promise.all([...bons, c2].map(textos))).every((k) => k === 4), 5000));
    await g.ana.manda('segue');
    espera('os outros seguem iguais', await calma(bons));
    resultado['erros'] = [...bons, c2].flatMap((n) => n.erros).slice(0, 3);
  },
  async 'volta-no-tempo-e-escreve'() {
    // Volta no tempo e escreve antes de ouvir os outros.
    const g = await grupo(['bia', 'caio', 'duda']);
    const [, bia, caio, duda] = g.nos as [No, No, No, No];
    await caio.manda('um');
    await calma(g.nos);
    g.fios.filter((f) => f.a === caio || f.b === caio).forEach((f) => f.corta());
    const l1 = caio.base.store; await caio.fecha(); await l1.close().catch(() => {});
    cpSync(join(pasta, 'caio'), join(pasta, 'caio-antes'), { recursive: true });
    const c1 = await abre('caio', g.ana.chave);
    for (const n of [g.ana, bia, duda]) g.fios.push(liga(c1, n));
    await c1.manda('dois'); await c1.manda('três');
    await calma([g.ana, bia, duda, c1]);
    g.fios.filter((f) => f.a === c1).forEach((f) => f.corta());
    const l2 = c1.base.store; await c1.fecha(); await l2.close().catch(() => {});
    const c2 = await abre('caio', g.ana.chave, { dir: 'caio-antes' });
    const volta = (): void => { for (const n of [g.ana, bia, duda]) g.fios.push(liga(c2, n)); };
    const escreveu = await c2.manda('quatro').then(() => true, () => false); volta();
    resultado['quem voltou no tempo conseguiu escrever'] = escreveu;
    const bons = [g.ana, bia, duda];
    await dorme(1500);
    const textos = async (n: No): Promise<number> => (await n.estado()).ds.messages.size;
    const comPrazo = <T>(p: Promise<T>): Promise<T | 'parado'> => Promise.race([p.catch(() => 'parado' as const), dorme(3000).then(() => 'parado' as const)]);
    resultado['mensagens nos outros'] = (await Promise.all(bons.map((n) => comPrazo(textos(n))))).join(' ');
    // O computador que voltou no tempo pode ficar parado: aqui interessa que os outros não fiquem.
    resultado['e em quem voltou no tempo'] = await comPrazo(textos(c2));
    resultado['a quarta chegou aos outros'] = (await comPrazo(textos(bia))) === 4;
    await g.ana.manda('segue');
    espera('os outros seguem iguais', await calma(bons));
    resultado['erros'] = [...bons, c2].flatMap((n) => n.erros).slice(0, 3);
  },
  async 'copia-da-pasta-conserto'() {
    // O mesmo, com o conserto inteiro: a minoria refaz a cópia com a mesma conta, e quem duplicou sai.
    const g = await grupo(['bia', 'caio', 'duda', 'eva']);
    const [, bia, caio, duda, eva] = g.nos as [No, No, No, No, No];
    await caio.manda('antes da cópia');
    await calma(g.nos);
    g.fios.filter((f) => f.a === caio || f.b === caio).forEach((f) => f.corta());
    const store = caio.base.store;
    await caio.fecha(); await store.close().catch(() => {});
    cpSync(join(pasta, 'caio'), join(pasta, 'caio-copia'), { recursive: true });
    const c1 = await abre('caio', g.ana.chave);
    const c2 = await abre('caio', g.ana.chave, { dir: 'caio-copia' });
    separa(g, [g.ana, bia], [duda, eva]);
    g.fios.push(liga(c1, g.ana), liga(c1, bia), liga(c2, duda), liga(c2, eva));
    await c1.manda('versão um'); await c2.manda('versão dois'); await c2.manda('versão dois, de novo');
    await dorme(1200);
    junta(g, [g.ana, bia], [duda, eva]);
    const lados = await calma([g.ana, bia, duda, eva], 3000);
    espera('antes do conserto, estão divididos', !lados);
    // O Hypercore fecha o registro em conflito em todas as sessões e para de entregá-lo: quem chega
    // depois espera por ele para sempre. Quem ficou na maioria reabre a comunidade, já sem a
    // minoria e sem quem duplicou.
    g.fios.forEach((f) => f.corta());
    // O pior caso: a minoria escreve já sozinha, e ninguém mais tem o que ela escreveu.
    await duda.manda('duda, antes de refazer'); await eva.manda('eva, antes de refazer');
    let [ana, bia2] = [g.ana, bia];
    if (!process.env['C3_SEM_REABRIR']) {
      const reabre = async (n: No): Promise<No> => { const l = n.base.store; await n.fecha(); await l.close().catch(() => {}); return abre(n.nome, g.ana.chave); };
      [ana, bia2] = [await reabre(g.ana), await reabre(bia)];
    }
    g.fios.push(liga(ana, bia2));
    const convite = await ana.convida('refaz');
    const refeitos: No[] = [];
    for (const [velho, dir] of [[duda, 'duda-2'], [eva, 'eva-2']] as const) {
      const n = await abre(velho.nome, g.ana.chave, { dir, par: velho.par });
      for (const x of [ana, bia2, ...refeitos]) g.fios.push(liga(x, n));
      await ate(async () => (await n.estado()).ds.members.has(n.id), 6000);
      await ana.recebe(await n.pedido(convite));
      const t = performance.now();
      const voltou = await ate(async () => { await n.base.update(); return n.base.writable; }, 8000);
      if (!voltou && process.env['DIAG']) {
        for (const x of [ana, bia2, n]) {
          passo_(`${x.nome}: ordem ${x.base.view.length}/${x.base.view.signedLength} espera=${x.base._appending?.length ?? 0} avançando=${x.base._advancing !== null} escritores=${[...x.base.activeWriters].map((w: any) => `${w.core.key.toString('hex').slice(0, 4)}:${w.length}/${w.available}/${w.core.length}(${w.core.contiguousLength})${w.core.closed ? ' FECHADO' : ''}`).join(' ')}`);
          passo_(`   conhece ${[...x.conhecidos].map(([k, l]) => `${k.slice(0, 4)}:${l}`).join(' ')}`);
        }
      }
      espera(`${velho.nome} volta a escrever`, voltou, `${Math.round((performance.now() - t) / 100) / 10} s`);
      // O registro antigo deixa de valer na reentrada, e pode depender de um bloco que só a versão
      // descartada tinha. O que era da própria pessoa e não está na ordem da maioria vai de novo.
      const la = await proprias(n, n.id);
      for (const [env, texto] of await proprias(velho, n.id)) if (!la.has(env)) await n.manda(texto);
      refeitos.push(n);
    }
    await ana.faz('mod.ban', { targetKey: caio.par.publicKey } as never);
    const todos = [ana, bia2, ...refeitos];
    for (const n of todos) { await n.hora(); await n.manda('de volta'); }
    espera('todos iguais e confirmando', await calma(todos, 10_000), todos.map((n) => `${n.nome} ${n.base.view.length}/${n.base.view.signedLength}`).join(', '));
    const textos = [...(await proprias(ana, duda.id)).values(), ...(await proprias(ana, eva.id)).values()];
    const vezes = ['duda, antes de refazer', 'eva, antes de refazer'].map((x) => textos.filter((y) => y === x).length);
    espera('o que a minoria escreveu está lá, uma vez cada', vezes.every((v) => v === 1), vezes.join(' e '));
  },
  async 'copia-da-pasta'() {
    // A mesma pasta de dados em dois computadores: o mesmo registro passa a ter duas versões.
    const g = await grupo(['bia', 'caio', 'duda', 'eva']);
    const [, bia, caio, duda, eva] = g.nos as [No, No, No, No, No];
    await caio.manda('antes da cópia');
    await calma(g.nos);
    g.fios.filter((f) => f.a === caio || f.b === caio).forEach((f) => f.corta());
    const store = caio.base.store;
    await caio.fecha(); await store.close().catch(() => {});
    cpSync(join(pasta, 'caio'), join(pasta, 'caio-copia'), { recursive: true });
    const c1 = await abre('caio', g.ana.chave);
    const c2 = await abre('caio', g.ana.chave, { dir: 'caio-copia' });
    separa(g, [g.ana, bia], [duda, eva]);
    g.fios.push(liga(c1, g.ana), liga(c1, bia), liga(c2, duda), liga(c2, eva));
    await c1.manda('versão um'); await c2.manda('versão dois');
    await dorme(1200);
    junta(g, [g.ana, bia], [duda, eva]);
    const bons = [g.ana, bia, duda, eva];
    const ok = await calma(bons, 8000);
    resultado['os outros continuam iguais'] = ok;
    resultado['tamanhos (ordem/confirmado)'] = bons.map((n) => `${n.nome} ${n.base.view.length}/${n.base.view.signedLength}`).join(', ');
    await g.ana.manda('a conversa segue?'); await eva.manda('segue?');
    resultado['a conversa segue para todos'] = await ate(async () => {
      for (const n of bons) if ((await n.estado()).ds.messages.size < 3) return false;
      return true;
    }, 6000);
    resultado['iguais depois'] = await calma(bons, 6000);
    const e = await g.ana.estado();
    resultado['guardiões'] = [...g.nos, c1].filter((n, i, v) => v.findIndex((x) => x.id === n.id) === i && (e.escritores.get(n.writer)?.guardiaoDesde ?? null) !== null).map((n) => n.nome).join();
    const versao = async (n: No): Promise<string> => {
      for (let i = n.base.view.length - 1; i >= 0; i--) { const b: Buffer = await n.base.view.get(i); if (b.subarray(0, 32).toString('hex') === c1.writer) return `${/versão (um|dois)/.exec(b.toString('utf8'))?.[1] ?? '?'}@${i}`; }
      return 'nenhuma';
    };
    resultado['versão em cada um'] = (await Promise.all(bons.map(async (n) => `${n.nome} ${await versao(n)}`))).join(', ');
    // Conserto: quem ficou na versão que a maioria não confirmou refaz a cópia a partir da confirmada.
    const nova = await abre('duda', g.ana.chave, { dir: 'duda-refeita' });
    g.fios.push(liga(nova, g.ana), liga(nova, bia));
    const igual = await ate(async () => resumo(await nova.estado()) === resumo(await g.ana.estado()), 8000, 50);
    resultado['cópia refeita fica igual à maioria'] = igual;
    // Banir quem fez isso resolve?
    await g.ana.faz('mod.ban', { targetKey: caio.par.publicKey } as never);
    for (const n of bons) { await n.hora(); await n.manda('depois do ban').catch(() => ''); }
    resultado['iguais depois de banir'] = await calma(bons, 6000);
    resultado['depois de banir (ordem/confirmado)'] = bons.map((n) => `${n.nome} ${n.base.view.length}/${n.base.view.signedLength}`).join(', ');
    resultado['erros'] = bons.flatMap((n) => n.erros).slice(0, 3);
  },
};

process.on('uncaughtException', (err) => { resultado['exceção'] = err.message; });
process.on('unhandledRejection', (err) => { resultado['rejeição'] = (err as Error)?.message ?? String(err); });
const f = cenarios[qual];
if (f === undefined) { console.log(Object.keys(cenarios).join(' ')); process.exit(2); }
await f().catch((err: Error) => { falhou = true; resultado['lançou'] = err.stack?.split('\n').slice(0, 3).join(' '); });
console.log(JSON.stringify({ criterio: 3, cenario: qual, falhou, resultado }));
rmSync(pasta, { recursive: true, force: true });
process.exit(falhou ? 1 : 0);
