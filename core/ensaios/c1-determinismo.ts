// Critério 1 — todos chegam ao mesmo estado, seja qual for a ordem de chegada.
//   node ensaios/c1-determinismo.ts <pasta> <semente inicial> <rodadas> [limite em segundos]
//   (G15_AVISO_MS=200 encurta o intervalo de aviso e, com ele, a rodada)
//
// Cada rodada sorteia pessoas, relógios (um em cada cinco errado por dias), quedas de rede e
// ações das regras reais. No fim liga todo mundo e exige: mesmo estado; nada confirmado mudou
// depois; e todo registro de quem nunca saiu está na ordem comum.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { No, hex, naoEscreve, type Par } from './apoio/no.ts';
import { ate, dorme, liga, sorteio, type Fio } from './apoio/rede.ts';
import { decodifica } from '../src/l1/ordem/index.ts';
import { resumo, texto } from './apoio/resumo.ts';
import { DIA, REGRA_PADRAO, type Regra } from '../src/l1/ordem/index.ts';
import { ALL_PERMISSIONS, permissionNumber } from '../src/l1/permissions/index.ts';

const [pasta, ini, qtd] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4])];
const NOMES = ['ana', 'bia', 'caio', 'duda', 'eva', 'fabi'];
// Pasta de uma rodada interrompida não pode contaminar esta.
rmSync(pasta, { recursive: true, force: true });
const T0 = 1_790_000_000_000;
const AVISO_MS = Number(process.env['G15_AVISO_MS'] ?? 1000);
// Para isolar a causa de uma falha: quantos guardiões, e se quem some é trocado.
const regra: Regra = {
  ...REGRA_PADRAO,
  maximo: Number(process.env['G15_MAX'] ?? REGRA_PADRAO.maximo),
  ...(process.env['G15_SEM_TROCA'] ? { ausenciaMs: Infinity } : {}),
};
const conta: Record<string, number> = {};
const soma = (k: string, n = 1): void => { conta[k] = (conta[k] ?? 0) + n; };

async function rodada(semente: number): Promise<string | null> {
  fase = 'ações';
  const r = sorteio(semente);
  const um = <T>(v: readonly T[]): T | undefined => v[Math.floor(r() * v.length)];
  let tempo = T0;
  const nos: No[] = [];
  abertosAgora = nos;
  const nova = async (i: number, chave: Buffer | null): Promise<No> => {
    const erro = r() < 0.2 ? (r() - 0.5) * 40 * DIA : (r() - 0.5) * 20_000;
    const n = await No.abre(join(pasta, `r${semente}`, NOMES[i]!), { nome: NOMES[i]!, chave, ack: 15, aviso: AVISO_MS, regra, agora: () => Math.floor(tempo + erro) });
    return n;
  };
  const ana = await nova(0, null);
  nos.push(ana);
  await ana.cria();
  const fios: Fio[] = [];
  // O que cada um já viu confirmado: não pode mudar nunca mais.
  const firme = new Map<No, Buffer[]>();
  const observa = async (n: No): Promise<string | null> => {
    const v = n.view;
    const lista = firme.get(n) ?? [];
    firme.set(n, lista);
    while (lista.length < v.signedLength) lista.push(await v.get(lista.length));
    return null;
  };
  const convites: Par[] = [await ana.convida(`g${semente}`), await ana.convida(`u${semente}`, 1)];
  for (let i = 1; i < 4 + Math.floor(r() * 2); i++) {
    const n = await nova(i, ana.chave);
    nos.push(n);
    fios.push(liga(ana, n));
    await ana.recebe(await n.pedido(convites[0]!));
  }
  const gravados: { quem: No; valor: string }[] = [];
  const saiu = new Set<No>();
  const cargos: string[] = [];
  const passos = 24 + Math.floor(r() * 16);
  for (let k = 0; k < passos; k++) {
    tempo += Math.floor(r() * r() * 0.4 * DIA);
    // Rede: liga ou corta alguém.
    if (r() < 0.5) {
      const a = um(nos)!; const b = um(nos)!;
      const f = fios.findIndex((x) => x.vivo() && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));
      if (f >= 0) { fios[f]!.corta(); fios.splice(f, 1); soma('cortes'); } else if (a !== b) fios.push(liga(a, b));
    }
    const n = um(nos)!;
    const alvo = um(nos)!;
    const d = r();
    try {
      const e = await n.estado();
      const canal = um([...e.ds.channels.keys()]);
      const msg = um([...e.ds.messages.keys()]);
      const antes = n.base.local.length;
      // Quem entrou e foi isolado antes de baixar qualquer coisa não tem onde escrever: `manda` esperaria 10 s.
      if (d < 0.34 && canal === undefined) throw new Error('sem canal');
      if (d < 0.34) await n.manda(`m${k}`, canal);
      else if (d < 0.42) await n.hora();
      else if (d < 0.48 && msg !== undefined) await n.faz('message.delete', { messageId: msg } as never, { kind: 'channel', channelId: e.ds.messages.get(msg)!.channelId });
      else if (d < 0.54) cargos.push(n.idDe('role', await n.faz('role.create', { name: `c${k}`, color: 1, permissions: ALL_PERMISSIONS.filter(() => r() < 0.6).map(permissionNumber), mentionable: true } as never)));
      else if (d < 0.68) {
        const base = [...(e.ds.members.get(alvo.id)?.roleIds ?? [])];
        const c = um([...e.ds.roles.keys()]);
        await n.faz('member.setRoles', { targetKey: alvo.par.publicKey, roleIds: [...new Set([...base, ...(c === undefined ? [] : [c])])] } as never);
      } else if (d < 0.72) await n.faz('mod.timeout', { targetKey: alvo.par.publicKey, until: e.hora + DIA } as never);
      else if (d < 0.76) { saiu.add(alvo); await n.faz('mod.kick', { targetKey: alvo.par.publicKey } as never); }
      else if (d < 0.8) { saiu.add(alvo); await n.faz('mod.ban', { targetKey: alvo.par.publicKey } as never); }
      else if (d < 0.83) { await n.faz('mod.revokeBan', { targetKey: alvo.par.publicKey } as never); }
      else if (d < 0.86 && n !== ana) { saiu.add(n); await n.faz('member.leave', {} as never); }
      else if (d < 0.9 && e.ds.categories.size > 0) await n.faz('channel.create', { categoryId: um([...e.ds.categories.keys()])!, type: 0, name: `canal${k}`, readOnlyForRoleIds: [] } as never);
      else if (d < 0.92 && canal !== undefined) await n.faz('channel.delete', { channelId: canal } as never);
      else if (d < 0.94) convites.push(await n.convida(`${semente}-${k}`, r() < 0.5 ? 1 : undefined));
      else {
        // Alguém entra (ou volta), pela mão de quem estiver ligado.
        const novo = nos.length < NOMES.length ? await nova(nos.length, ana.chave) : alvo;
        if (!nos.includes(novo)) { nos.push(novo); }
        saiu.add(novo); // pode ser recusado: não entra na conta de "nunca saiu"
        fios.push(liga(novo, n));
        await n.recebe(await novo.pedido(um(convites)!));
      }
      for (let i = antes; i < n.base.local.length; i++) {
        const { valor } = decodifica(n.writer, i, (await n.base.local.get(i))!);
        if (valor.length > 0) gravados.push({ quem: n, valor: valor.toString('hex') });
      }
      soma('ações');
    } catch (err) {
      if (!naoEscreve(err)) return `ação lançou: ${(err as Error).stack}`;
      soma('sem direito de escrever');
    }
    if (r() < 0.4) await dorme(Math.floor(r() * 12));
    for (const x of nos) await observa(x);
  }
  // Todos ligados com todos.
  fase = 'juntar';
  fios.forEach((f) => f.corta());
  for (let i = 0; i < nos.length; i++) for (let j = i + 1; j < nos.length; j++) fios.push(liga(nos[i]!, nos[j]!));
  let ativos: No[] = [];
  const iguais = async (): Promise<boolean> => {
    const e = await ana.estado();
    ativos = nos.filter((n) => e.ds.members.get(n.id)?.state === 'active' && e.escritorDe.get(n.id) === n.writer);
    const h = await Promise.all(ativos.map(async (n) => { await n.base.update(); return hex(n.base.resumo); }));
    if (new Set(h).size !== 1) return false;
    const rs: string[] = [];
    for (const n of ativos) rs.push(resumo(await n.estado()));
    return new Set(rs).size === 1;
  };
  const diagnostico = async (rotulo: string): Promise<void> => {
    const e = await ana.estado();
    console.error(`semente ${semente} ${rotulo}: ${nos.map((n) => `${n.nome}(${e.ds.members.get(n.id)?.state ?? 'nunca entrou'}${n.base.writable ? ' escreve' : ''}${e.escritorDe.get(n.id) === n.writer ? '' : ' OUTRO-ESCRITOR'}) local=${n.base.local.length} vista=${n.view.length}/${n.view.signedLength} h=${n.base.h} fila=${n.base.fila.length} guardas=${n.guardas().length}`).join('\n   ')}`);
    console.error(`   invalida=${e.ds.communityInvalid} seq=${e.seq} guardiões=${[...e.escritores].filter(([, p]) => p.guardiaoDesde !== null).map(([w]) => nos.find((n) => n.writer === w)?.nome ?? w.slice(0, 6)).join()}`);
    const quem = (k: string): string => nos.find((n) => n.writer === k)?.nome ?? k.slice(0, 6);
    for (const x of nos) console.error(`   ${x.nome} registros ${[...x.base.regs.values()].map((y) => `${quem(y.w)}:${y.inicio}/${y.pronto}/${y.lidos}/${y.core.length}<${Math.max(y.alvo, y.conhecido)}`).join(' ')} fatos=${JSON.stringify(x.base.fatos)}`);
    for (const x of nos) { const { base: b } = x; console.error(`   ${x.nome} relógio ${((x.agora() - tempo) / DIA).toFixed(2)} dias, acerto ${(b.desvio / DIA).toFixed(2)}, corte às ${((b.firme.hora - tempo) / DIA).toFixed(2)}; confirma ${b.guardas.map((g) => nos.find((n) => n.id === g)?.nome).join()}; votos ${[...b.votacao.votos.values()].map((v) => `${nos.find((n) => n.id === v.id)?.nome}:${v.prometido?.r ?? '-'}/${v.aceito === null ? '-' : `${v.aceito.c.r}:${v.aceito.corte.slice(0, 4)}`}`).join(' ')}; ofertas ${[...b.votacao.ofertas.values()].map((o) => `${o.c.r}:${o.hash.slice(0, 4)} às ${((o.corte.hora - tempo) / DIA).toFixed(2)}`).join(' ')}; vizinhos ${[...b.vizinhos].map((v) => `${nos.find((n) => n.id === v.deQuem)?.nome}${v.trocando ? '' : '?'}${v.reservado ? '!' : ''}${v.adiantado === null ? '-' : (v.adiantado / DIA).toFixed(2)}`).join(' ')}`); }
    // A ordem de cada um, como "autor + impressão curta do registro"; `|` marca até onde está confirmado.
    for (const x of nos) {
      const v = x.view; const o: string[] = [];
      for (let i = 0; i < v.length; i++) { const b = (await v.get(i)) as Buffer; if (i === v.signedLength) o.push('|'); o.push(`${quem(b.toString('hex', 0, 32)).slice(0, 1)}${createHash('sha1').update(b).digest('hex').slice(0, 3)}`); }
      console.error(`   ordem ${x.nome.padEnd(5)} ${o.join(' ')}`);
    }
    console.error(`   erros: ${nos.flatMap((n) => n.erros.map((m) => `${n.nome}: ${m}`)).slice(0, 4).join(' | ')}`);
    const ts = await Promise.all(ativos.map(async (n) => texto(await n.estado())));
    const o = ts.find((x) => x !== ts[0]);
    if (o !== undefined) { let i = 0; while (o[i] === ts[0]![i]) i++; console.error(`   estados: ...${ts[0]!.slice(Math.max(0, i - 160), i + 120)}\n        <>  ...${o.slice(Math.max(0, i - 160), i + 120)}`); }
  };
  let problema: string | null = null;
  const inicio = performance.now();
  // Iguais por um instante não basta: quem saiu ainda pode entregar algo antigo no próximo aviso.
  const assentou = async (ms: number): Promise<boolean> => {
    const fim = Date.now() + ms;
    while (await ate(iguais, Math.max(1, fim - Date.now()), 20)) {
      const h = hex(ana.base.resumo);
      await dorme(AVISO_MS * 2);
      if ((await iguais()) && hex(ana.base.resumo) === h) return true;
      soma('mudou depois de igual');
      if (Date.now() > fim) return false;
    }
    return false;
  };
  let junto = await assentou(6000);
  if (!junto) {
    // Parado: o próximo registro de alguém destrava? (No produto, a presença periódica.)
    soma('parou até alguém escrever');
    if (process.env['DIZ']) await diagnostico('parado');
    await um(ativos.filter((n) => n.base.writable))?.hora().catch(() => {});
    junto = await assentou(6000);
    if (process.env['DIZ']) console.error(`   destravou com um registro: ${junto}`);
  }
  if (!junto) problema = `não convergiu: ${ativos.map((n) => `${n.nome}=${n.view.length}/${n.view.signedLength}`).join(' ')}`;
  conta['convergência máx. ms'] = Math.max(conta['convergência máx. ms'] ?? 0, Math.round(performance.now() - inicio));
  if (problema === null) {
    // Mesma ordem ainda não é tudo: o que importa é o estado das regras.
    const rs: string[] = [];
    for (const n of ativos) rs.push(resumo(await n.estado()));
    if (new Set(rs).size !== 1) problema = 'mesma ordem, estados diferentes';
    // Quem já saiu ainda pode entregar algo antigo e mudar a parte provisória: lê até ler igual.
    const v = ana.view;
    let blocos: Buffer[] = [];
    for (let i = 0; i < 20; i++) {
      const antes = hex(ana.base.resumo);
      blocos = [];
      for (let k = 0; k < v.length; k++) blocos.push(await v.get(k));
      if (hex(ana.base.resumo) === antes && blocos.length === v.length) break;
      soma('ordem mudou durante a leitura');
      await dorme(30);
    }
    const final = new Set(blocos.map((b) => b.toString('hex')));
    // Quem já foi retirado também conta: o que ele viu confirmado é a mesma ordem.
    for (const n of nos) for (const [i, b] of (firme.get(n) ?? []).entries()) if (blocos[i] === undefined || !blocos[i]!.equals(b)) problema ??= `confirmado mudou em ${n.nome} na posição ${i}`;
    for (const g of gravados) if (!saiu.has(g.quem) && !final.has(g.quem.writer + g.valor)) problema ??= `registro de ${g.quem.nome} se perdeu (tipo ${g.valor.slice(0, 2)}, ${g.valor.length / 2} bytes; na ordem ${v.length}/${v.signedLength})`;
    // O estado é função só da ordem: reinterpretar do zero tem de dar o mesmo.
    // Em todos, e não só em quem criou: cada um chegou até aqui por um caminho.
    for (const n of nos) {
      // estadoFirme() chama update(). Entre as duas leituras podia entrar um
      // corte novo, sobretudo em quem já saiu. Compare a mesma altura.
      await n.base.update();
      const igual = await n.base.exclusivo(async () => {
        const refeito = await n.base.reinterpreta();
        return refeito !== null && resumo(refeito) === resumo(n.base.firme);
      });
      if (!igual) problema ??= `reinterpretar do zero dá outro estado em ${n.nome}`;
    }
    soma('registros na ordem', v.length);
    const e = await ana.estado();
    soma('banidos', [...e.ds.members.values()].filter((m) => m.state === 'banned').length);
    soma('de saída', [...e.ds.members.values()].filter((m) => m.state === 'left').length);
  }
  soma('guardiões no fim', ana.guardas().length);
  soma('cortes confirmados', ana.base.h);
  for (const n of nos) for (const [k, v] of Object.entries(n.base.fatos)) soma(`fato: ${k}`, v);
  soma('reinterpretações', nos.reduce((a, n) => a + n.base.interpretados, 0));
  for (const n of nos) if (n.erros.length > 0) problema ??= `${n.nome}: ${n.erros[0]}`;
  fios.forEach((f) => f.corta());
  for (const n of nos) { const m = await n.base.exclusivo(() => n.view.confere(n.base.firme, texto)); if (m !== null) problema ??= `${n.nome}: ${m}`; }
  fase = 'fechar';
  for (const n of nos) await n.fecha();
  rmSync(join(pasta, `r${semente}`), { recursive: true, force: true });
  return problema;
}

const falhas: string[] = [];
let atual = 0;
let fase = '';
let abertosAgora: No[] = [];
// Se travar, diz onde estava.
process.on('SIGTERM', () => {
  console.error(`TRAVOU na semente ${atual}, fase ${fase}`);
  for (const n of abertosAgora) { const b = n.base; console.error(`   ${n.nome} h=${b.h} fila=${b.fila.length} ordem=${b.length}/${b.n} fechando=${b.closing} registros ${[...b.regs.values()].map((y) => `${y.w.slice(0, 4)}:${y.inicio}/${y.pronto}/${y.lidos}/${y.core.length}<${Math.max(y.alvo, y.conhecido)}`).join(' ')}`);
    for (const v of b.vizinhos) console.error(`      vizinho ${v.deQuem.slice(0, 4) || '?'} vivo=${v.vivo} h=${v.h} ocupado=${v.ocupado} tem=${[...v.tem].map(([w, [k]]) => `${w.slice(0, 4)}:${k}`).join()} ligado=${[...b.regs.values()].filter((r) => r.core.core?.replicator.peers.some((p: any) => p.protomux === v.mux)).map((r) => { const p: any = r.core.core.replicator.peers.find((q: any) => q.protomux === v.mux); return `${r.w.slice(0, 4)}:${p.remoteOpened}/${p.remoteLength}/${p.remoteSynced}/${p.paused}`; }).join()}`); }
  process.exit(1);
});
process.on('uncaughtException', (err) => {
  falhas.push(`semente ${atual}: DERRUBOU o processo (${fase}): ${err.message}`);
  console.error(falhas.at(-1), err.stack);
  console.log(JSON.stringify({ criterio: 1, conta: { rodadas: 0, ...conta }, falhas }));
  process.exit(1);
});
const t = performance.now();
const prazo = Number(process.argv[5] ?? 3600) * 1000;
for (let s = ini; s < ini + qtd && performance.now() - t < prazo; s++) {
  const t1 = performance.now();
  atual = s;
  const p = await rodada(s).catch((err: Error) => `lançou: ${err.stack}`);
  if (p !== null) { falhas.push(`semente ${s}: ${p}`); console.error(falhas.at(-1)); }
  soma('rodadas');
  soma('segundos somados', (performance.now() - t1) / 1000);
  conta['rodada mais longa máx. s'] = Math.max(conta['rodada mais longa máx. s'] ?? 0, Math.round((performance.now() - t1) / 100) / 10);
}
console.log(JSON.stringify({ criterio: 1, segundos: Math.round((performance.now() - t) / 100) / 10, conta, falhas }));
rmSync(pasta, { recursive: true, force: true });
process.exit(falhas.length === 0 ? 0 : 1);
