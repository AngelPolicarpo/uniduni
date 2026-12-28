// Critério 3 — ninguém ganha poder com ações simultâneas, e quem foi banido não volta.
//   node ensaios/c3-seguranca.ts <pasta> <cenário>
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { situacao } from './apoio/computador.ts';
import { No, assina, parDe, type Par } from './apoio/no.ts';
import { ate, dorme, liga, type Fio } from './apoio/rede.ts';
import { resumo } from './apoio/resumo.ts';
import { DIA } from '../src/l1/ordem/index.ts';
import { TAG, vinculo } from '../src/l1/ordem/index.ts';
import { KINDS, decodeEnvelope, decodeOp, decodePayload, sequenceScopeKey } from '../src/l1/opCodec/index.ts';
import { entityId } from '../src/l1/idgen/index.ts';
import { ALL_PERMISSIONS, permissionNumber } from '../src/l1/permissions/index.ts';

const [pasta, qual] = [process.argv[2]!, process.argv[3]!];
rmSync(pasta, { recursive: true, force: true });
const resultado: Record<string, unknown> = {};
let falhou = false;
const passo_ = (x: string): void => { if (process.env['DIZ']) console.error(new Date().toISOString().slice(17, 23), x); };
const espera = (nome: string, ok: boolean, extra?: unknown): void => {
  resultado[nome] = ok ? (extra === undefined ? 'ok' : `ok (${extra})`) : `FALHOU (${extra ?? ''})`;
  if (!ok) falhou = true;
};
const abre = (nome: string, chave: Buffer | null, o: { agora?: () => number; dir?: string; par?: Par } = {}): Promise<No> =>
  No.abre(join(pasta, o.dir ?? nome), { nome, chave, ack: 40, aviso: 150, ...(o.agora ? { agora: o.agora } : {}), ...(o.par ? { par: o.par } : {}) });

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
const confirmado = async (n: No): Promise<boolean> => { await n.base.update(); return n.view.signedLength === n.view.length; };
/** Todos iguais e com tudo confirmado. */
async function calma(nos: No[], ms = 8000): Promise<boolean> {
  return ate(async () => (await iguais(nos)) && (await Promise.all(nos.map(confirmado))).every(Boolean), ms, 40);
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
    // O mesmo, antes de a maioria confirmar: aqui a ordem decide, e tem de favorecer quem está acima.
    const g = await grupo(['bia', 'caio', 'duda', 'eva']);
    const [, bia, caio, duda, eva] = g.nos as [No, No, No, No, No];
    const mod = await cargo(g, 'mod', ['ban_members', 'kick_members', 'manage_roles'], [bia]);
    const baixo = await cargo(g, 'baixo', ['kick_members'], []);
    separa(g, [bia, caio, duda, eva], [g.ana]);
    separa(g, [bia], [caio, duda, eva]);
    const semMod = [...(await g.ana.estado()).ds.members.get(bia.id)!.roleIds].filter((x) => x !== mod);
    await g.ana.faz('member.setRoles', { targetKey: bia.par.publicKey, roleIds: semMod } as never);
    const deDuda = [...(await bia.estado()).ds.members.get(duda.id)!.roleIds];
    const daAna = g.ana.base.local.length as number;
    await bia.faz('member.setRoles', { targetKey: duda.par.publicKey, roleIds: [...deDuda, baixo] } as never);
    const daBia = bia.base.local.length as number;
    junta(g, [bia, g.ana], [caio, duda, eva]); junta(g, [bia], [g.ana]);
    espera('todos concordam', await ate(() => iguais(g.nos), 8000, 40));
    const sozinho = await calma(g.nos);
    resultado['a confirmação precisou de mais um registro'] = !sozinho;
    if (!sozinho) await g.ana.hora();
    espera('tudo confirmado', sozinho || (await calma(g.nos)));
    const ficou = await temCargo(g.ana, duda, baixo);
    resultado['o cargo dado na corrida ficou'] = ficou;
    // Em que corte cada ação foi confirmada. Se a maioria confirmou a de bia antes de a outra chegar a ela, bia ainda
    // mandava quando a ordem ficou definitiva, e o cargo fica. No mesmo corte, ou depois, não pode ficar.
    const corteDe = async (w: string, n: number): Promise<number> => { for (let h = 1; h <= g.ana.base.h; h++) if (g.ana.base.fechadoEm(h).corte.relogio.some(([x, k]) => x === w && k >= n)) return h; return Infinity; };
    const antes = (await corteDe(bia.writer, daBia)) < (await corteDe(g.ana.writer, daAna));
    resultado['a maioria confirmou antes de saber'] = antes;
    espera('o cargo dado na corrida só fica se foi confirmado antes', ficou === antes);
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
    espera('fica sabendo que está fora', await ate(async () => { await duda.base.update(); return !duda.base.writable || duda.base.dizemQueSaiu?.estado === 'banned'; }, 6000));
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
    const { env } = caio.op('message.send', { channelId: canal, content: 'guardada', mentions: [] } as never, { kind: 'channel', channelId: canal });
    await mau(Buffer.concat([Buffer.from([TAG.op]), env]));
    espera('repassar op alheia não vale', (await n()) === 0);
    await caio.manda('minha');
    espera('e não atrapalha a dona da op', await ate(async () => (await n()) === 1, 4000));
    // Entrada de uma pessoa nova com o registro de outra.
    const x = parDe('intrusa');
    const p = await (await abre('intrusa', g.ana.chave, { par: x })).pedido(g.convite);
    const roubado = Buffer.concat([Buffer.from([TAG.entrada]), caio.base.local.key!, assina(vinculo(g.ana.chave, caio.base.local.key!), x), p.subarray(97)]);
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
    await Promise.all([ate(async () => { await x.base.update(); return x.view.length > 6; }, 5000), ate(async () => { await y.base.update(); return y.view.length > 6; }, 5000)]);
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
    espera('a mensagem de quem sobrou some', e.ds.messages.size === 1, `${e.ds.messages.size} mensagem`);
    // Quem lhe conta que ficou de fora é o app, que pergunta de novo pelo convite. Aqui, o que importa é que nada dele entra.
    espera('ninguém mais o aceita', await ate(() => g.nos.every((n) => !n.base.aceita(saiu.id)), 5000));
    await saiu.manda('ainda estou aqui').catch(() => {});
    await dorme(2500);
    espera('nem o que ele escreve depois', (await Promise.all(g.nos.map((n) => n.estado()))).every((z) => z.ds.messages.size === 1));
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
    espera('são eles que confirmam', [...g.ana.guardas()].sort().join() === [...depois].sort().join());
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
    espera('quem voltou no tempo conseguiu escrever', escreveu);
    // Ninguém mexe em nada: o registro com duas versões para, outro começa, e o que ficou de fora é regravado.
    const todos = [g.ana, bia, duda, c2];
    const textos = async (n: No): Promise<number> => (await n.estado()).ds.messages.size;
    const chegaram = await ate(async () => (await Promise.all(todos.map(textos))).every((k) => k === 4), 12_000, 50);
    espera('as quatro mensagens estão em todos', chegaram, (await Promise.all(todos.map(textos))).join(' '));
    espera('e voltou a escrever', await ate(() => c2.base.writable, 8000));
    await c2.manda('cinco'); await g.ana.manda('segue');
    espera('todos seguem iguais', await calma(todos));
    if (!chegaram) for (const n of todos) console.error(situacao(n));
    resultado['fatos'] = c2.base.fatos;
    resultado['erros'] = todos.flatMap((n) => n.erros).slice(0, 3);
  },
  async 'copia-da-pasta'() {
    // A mesma pasta de dados em dois computadores: o mesmo registro passa a ter duas versões, uma em cada
    // metade do grupo. O grupo tem de se juntar sozinho, sem ninguém refazer nada.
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
    // O pior caso: cada metade escreve sozinha, e ninguém mais tem o que ela escreveu.
    await duda.manda('duda, dividida'); await bia.manda('bia, dividida');
    junta(g, [g.ana, bia], [duda, eva]);
    g.fios.push(liga(c1, c2));
    const bons = [g.ana, bia, duda, eva];
    const conta = async (n: No, t: string): Promise<number> => [...(await n.estado()).ds.messages.values()].length === 0 ? 0 : (await textosDe(n)).filter((x) => x === t).length;
    const todas = ['antes da cópia', 'versão um', 'versão dois', 'versão dois, de novo', 'duda, dividida', 'bia, dividida'];
    espera('os outros se juntam', await calma(bons, 12_000));
    espera('nada se perdeu nem se repetiu, nas duas cópias', await ate(async () => { for (const n of bons) for (const t of todas) if ((await conta(n, t)) !== 1) return false; return true; }, 15_000, 60));
    if (falhou) for (const n of [...bons, c1, c2]) console.error(situacao(n));
    resultado['vezes'] = Object.fromEntries(await Promise.all(todas.map(async (t) => [t, await conta(g.ana, t)])));
    espera('só um computador continua escrevendo', [c1, c2].filter((x) => !x.base.proprio.parado && x.base.writable).length === 1);
    for (const n of bons) await n.manda('de volta');
    espera('todos iguais e confirmando', await calma(bons, 10_000));
    if (falhou) for (const n of [...bons, c1, c2]) console.error(situacao(n));
    resultado['fatos'] = [c1, c2].map((x) => x.base.fatos);
    resultado['erros'] = [...bons, c1, c2].flatMap((n) => n.erros).slice(0, 3);
  },
};
async function textosDe(n: No): Promise<string[]> {
  await n.base.update();
  const e = await n.estado();
  const r: string[] = [];
  for (let i = 0; i < n.view.length; i++) {
    const v = await n.view.get(i);
    const env = v[32] === TAG.op ? decodeEnvelope(v.subarray(33)) : null;
    const op = env === null ? null : decodeOp(env.op);
    if (op?.kind === KINDS['message.send'] && e.ds.messages.has(entityId('message', n.chave, op.author, op.authorSeq, sequenceScopeKey(op.sequenceScope)))) r.push(decodePayload('message.send', op.payload)!.content);
  }
  return r;
}

process.on('uncaughtException', (err) => { resultado['exceção'] = err.message; });
process.on('unhandledRejection', (err) => { resultado['rejeição'] = (err as Error)?.message ?? String(err); });
const f = cenarios[qual];
if (f === undefined) { console.log(Object.keys(cenarios).join(' ')); process.exit(2); }
await f().catch((err: Error) => { falhou = true; resultado['lançou'] = err.stack?.split('\n').slice(0, 3).join(' '); });
if (Array.isArray(resultado['erros']) && resultado['erros'].length > 0) falhou = true;
console.log(JSON.stringify({ criterio: 3, cenario: qual, falhou, resultado }));
rmSync(pasta, { recursive: true, force: true });
process.exit(falhou ? 1 : 0);
