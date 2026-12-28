// Fase 0b — o protótipo entre computadores de verdade, pela internet. Sem servidor nosso: os computadores se
// acham pela mesma rede pública (Hyperswarm) que o app usa.
//   node scripts/internet.ts cria  <pasta> <nome>            cria a comunidade e mostra o código de convite
//   node scripts/internet.ts entra <pasta> <nome> <código>
//   node scripts/internet.ts abre  <pasta>                   volta a uma comunidade em que já está
//
// Escreva e aperte Enter para mandar. /quem mostra quem está conectado; /sair fecha.
// O que interessa medir vai para <pasta>/diario.jsonl: horários, conexões e contagens. Nenhum texto de
// mensagem e nenhum endereço de internet entram ali.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import c from 'compact-encoding';
import Hyperswarm from 'hyperswarm';
import Protomux from 'protomux';
import sodium from 'sodium-native';
import { Computador, Lado, type Enlace } from '../src/computador.ts';
import { parDe } from '../src/no.ts';
import { TAG } from '../src/passo.ts';
import { dorme } from '../src/rede.ts';
import { decodeEnvelope, decodeOp, decodePayload, entityId, KINDS, sequenceScopeKey } from '../src/regras.ts';

const [, , como, pasta, ...resto] = process.argv;
if (!['cria', 'entra', 'abre'].includes(como ?? '') || pasta === undefined || (como !== 'abre' && resto[0] === undefined) || (como === 'entra' && resto[1] === undefined)) {
  console.error('uso: internet.ts cria <pasta> <nome> | entra <pasta> <nome> <código> | abre <pasta>');
  process.exit(2);
}
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
mkdirSync(pasta, { recursive: true, mode: 0o700 });
const arquivo = join(pasta, 'eu.json');
type Eu = { nome: string; semente: string; chave: string | null; convite: string | null };
if (como !== 'abre' && existsSync(arquivo)) { console.error(`já existe uma comunidade em ${pasta}: use "abre"`); process.exit(2); }
if (como === 'abre' && !existsSync(arquivo)) { console.error(`não há comunidade em ${pasta}`); process.exit(2); }
const eu: Eu = como === 'abre' ? JSON.parse(readFileSync(arquivo, 'utf8')) : { nome: resto[0]!, semente: hex(randomBytes(32)), chave: null, convite: null };
const guarda = (): void => writeFileSync(arquivo, JSON.stringify(eu), { mode: 0o600 });
if (como === 'entra') {
  const [chave, convite] = resto[1]!.split('.');
  if (!/^[0-9a-f]{64}$/.test(chave ?? '') || !/^[0-9a-f]{32}$/.test(convite ?? '')) { console.error('código de convite inválido'); process.exit(2); }
  eu.chave = chave!; eu.convite = convite!;
}
const anota = (o: string, x: object = {}): void => appendFileSync(join(pasta, 'diario.jsonl'), `${JSON.stringify({ t: Date.now(), o, ...x })}\n`);

const par = parDe(`internet/${eu.semente}`);
const pc = await Computador.abre(pasta, { nome: eu.nome, chave: eu.chave === null ? null : Buffer.from(eu.chave, 'hex'), par, ack: 1000, rapido: true }, {}, false, 'dados');
if (como === 'cria') {
  // O convite é sorteado aqui e só existe no código: quem não o tem não entra.
  eu.convite = hex(randomBytes(16));
  await pc.no.cria();
  await pc.no.convida(eu.convite);
  eu.chave = hex(pc.no.chave);
}
guarda();
anota('abriu', { como, id: pc.no.id.slice(0, 8), node: process.version, sistema: process.platform });

const membro = async (id: string): Promise<boolean> => (await pc.no.estado()).ds.members.get(id)?.state === 'active';
const nomeDe = async (id: string): Promise<string> => (await pc.no.estado()).ds.members.get(id)?.displayName ?? id.slice(0, 6);

// ── Conexões ────────────────────────────────────────────────────────────────────────────

const boot = process.env['G15_BOOT']?.split(',').map((x) => { const [host, port] = x.split(':'); return { host: host!, port: Number(port) }; });
const swarm = new Hyperswarm({ keyPair: par, ...(boot === undefined ? {} : { bootstrap: boot }) });
const conectados = new Map<string, { desde: number; ida: number | null; relogio: number | null }>();
let entrou = como !== 'entra';

swarm.on('connection', (fio: any) => {
  const dele = hex(fio.remotePublicKey);
  const lig = { desde: Date.now(), ida: null as number | null, relogio: null as number | null };
  conectados.set(dele, lig);
  anota('conectou', { com: dele.slice(0, 8), total: conectados.size });
  fio.on('error', (e: Error) => { anota('erro de conexão', { com: dele.slice(0, 8), erro: (e as any).code ?? e.message }); });
  // Quem já conversou uma vez procura o outro direto pela chave, sem esperar a rede anunciar.
  swarm.joinPeer(fio.remotePublicKey);

  const enlace = {
    a: pc, b: { nome: dele.slice(0, 6) }, vivo: true,
    // O protótipo derruba e refaz a conexão quando a cópia muda; aqui quem refaz é o Hyperswarm.
    derruba: () => { fio.destroy(); }, renova: () => { fio.destroy(); }, corta: () => { fio.destroy(); },
  } as unknown as Enlace;
  pc.liga(enlace);
  const lado = new Lado(pc, enlace, fio);

  const mux = Protomux.from(fio);
  const canal = mux.createChannel({ protocol: 'g15/internet' });
  const msg = canal.addMessage({ encoding: c.json, onmessage: (m: any) => { void recebe(m).catch((e: Error) => { anota('erro', { erro: e.message }); }); } });
  const recebe = async (m: any): Promise<void> => {
    if (m.t === 'ping') { msg.send({ t: 'pong', c: m.c, s: Date.now() }); return; }
    if (m.t === 'pong') { lig.ida = Date.now() - m.c; lig.relogio = Math.round(m.s - (m.c + lig.ida / 2)); return; }
    // Qualquer membro grava o pedido de quem chega; quem confere o convite são as regras, em todos.
    if (m.t === 'entrada' && pc.no.base.writable && !(await membro(dele))) { await pc.no.recebe(Buffer.from(m.v, 'base64')); anota('gravou uma entrada'); }
  };
  canal.open();
  const ritmo = setInterval(() => {
    // Quem diz ser uma pessoa tem de estar na conexão dela.
    if (lado.deQuem !== '' && lado.deQuem !== dele) { anota('identidade não confere', { com: dele.slice(0, 8) }); fio.destroy(); return; }
    msg.send({ t: 'ping', c: Date.now() });
  }, 10_000);
  msg.send({ t: 'ping', c: Date.now() });
  const pede = async (): Promise<void> => {
    while (!entrou && !fio.destroyed) {
      msg.send({ t: 'entrada', v: (await pc.no.pedido(parDe(`convite-${eu.convite}`))).toString('base64') });
      for (let i = 0; i < 50 && !entrou && !fio.destroyed; i++) await dorme(200);
    }
  };
  void pede().catch((e: Error) => { anota('erro', { erro: e.message }); });
  fio.on('close', () => {
    clearInterval(ritmo);
    lado.fim();
    pc.desliga(enlace);
    if (conectados.get(dele) === lig) conectados.delete(dele);
    anota('desconectou', { com: dele.slice(0, 8), durou: Date.now() - lig.desde, ida: lig.ida, total: conectados.size });
  });
});
const topico = Buffer.alloc(32);
sodium.crypto_generichash_batch(topico, [Buffer.from('g15/internet/1'), Buffer.from(eu.chave!, 'hex')]);
swarm.join(topico, { server: true, client: true });

// ── Tela ────────────────────────────────────────────────────────────────────────────────

const mostradas = new Set<string>();
let lida: { base: unknown; ate: number } = { base: null, ate: 0 };
let confirmadas = -1;
async function mostra(): Promise<void> {
  const e = await pc.no.estado();
  if (!entrou && await membro(pc.no.id) && pc.no.base.writable) { entrou = true; anota('entrou'); console.log('Você entrou. Pode escrever.'); void pc.no.hora().catch(() => {}); }
  // O que está confirmado não muda: relê só dali em diante, porque a parte provisória pode se rearrumar.
  const base = pc.no.base;
  if (lida.base !== base) lida = { base, ate: 0 };
  const firmeAgora = base.view.signedLength as number;
  for (let i = lida.ate; i < base.view.length; i++) {
    const v = ((await base.view.get(i)) as Buffer).subarray(32);
    const env = v[0] === TAG.op ? decodeEnvelope(v.subarray(1)) : null;
    const op = env === null ? null : decodeOp(env.op);
    if (op === null || op.kind !== KINDS['message.send']) continue;
    const id = entityId('message', pc.no.chave, op.author, op.authorSeq, sequenceScopeKey(op.sequenceScope));
    if (mostradas.has(id) || !e.ds.messages.has(id)) continue;
    mostradas.add(id);
    const autor = hex(op.author);
    if (autor === pc.no.id) continue;
    console.log(`${await nomeDe(autor)}: ${decodePayload('message.send', op.payload)!.content}`);
    // `escrita` é o relógio de quem mandou; a diferença entre relógios está nos resumos.
    anota('chegou', { id: id.slice(0, 12), de: autor.slice(0, 8), escrita: op.ts });
  }
  if (lida.base === pc.no.base) lida.ate = Math.min(firmeAgora, base.view.length);
  const [firme, total] = [pc.no.base.view.signedLength as number, pc.no.base.view.length as number];
  if (firme !== confirmadas) { confirmadas = firme; anota('confirmado', { ate: firme, de: total, guardioes: pc.no.guardas().length }); }
}
const tela = setInterval(() => { void mostra().catch((e: Error) => { anota('erro', { erro: e.message }); }); }, 300);
// "Estou aqui": é por isso que o grupo sabe quem aparece.
const presenca = setInterval(() => { if (entrou && pc.no.base.writable && pc.parado === null) void pc.no.hora().catch(() => {}); }, 10 * 60_000);
const resumo = setInterval(() => { anota('resumo', { conectados: conectados.size, ida: [...conectados.values()].map((x) => x.ida), relogio: [...conectados.values()].map((x) => x.relogio), fatos: pc.fatos, erros: pc.no.erros.length, memoria: Math.round(process.memoryUsage().rss / 1e6) }); }, 60_000);

console.log(entrou ? 'Pronto. Procurando os outros…' : 'Procurando a comunidade…');
if (como === 'cria') console.log(`\nCódigo de convite (quem o tiver entra):\n${eu.chave}.${eu.convite}\n`);
if (entrou) void pc.no.hora().catch(() => {});

const linha = createInterface({ input: process.stdin });
const fecha = async (): Promise<void> => {
  for (const t of [tela, presenca, resumo]) clearInterval(t);
  anota('fechou');
  await Promise.race([swarm.destroy(), dorme(4000)]);
  await pc.fecha();
  process.exit(0);
};
linha.on('line', (texto) => {
  void (async () => {
    if (texto === '/sair') { await fecha(); return; }
    if (texto === '/quem') { for (const [id, x] of conectados) console.log(`  ${await nomeDe(id)}: ida e volta ${x.ida ?? '?'} ms`); if (conectados.size === 0) console.log('  ninguém'); return; }
    if (texto.trim() === '') return;
    if (!entrou) { console.log('Ainda não entrou.'); return; }
    if (pc.parado !== null) { console.log(`Não dá para escrever daqui: ${pc.parado}.`); return; }
    const id = await pc.manda(texto);
    anota('mandei', { id: id.slice(0, 12), conectados: conectados.size });
  })().catch((e: Error) => { anota('erro', { erro: e.message }); console.log(`Não foi: ${e.message}`); });
});
process.on('SIGINT', () => { void fecha(); });
process.on('unhandledRejection', (e) => { anota('erro solto', { erro: (e as Error)?.message }); });
