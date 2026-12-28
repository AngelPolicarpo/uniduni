// Em que ordem ficam os registros que ainda não têm ordem. Função pura do conjunto: quem tem os mesmos
// registros chega à mesma lista, sem conversar com ninguém.
//
// Cada registro diz o que quem escreveu já tinha visto (`deps`): isso vem sempre antes dele. Entre os que
// ninguém tinha visto ("simultâneos"), a ação de quem tem mais autoridade vem primeiro, com tudo o que ela
// tinha visto; o resto fica pela hora em que foi escrito. Sem a primeira parte, quem acabou de perder um
// cargo poderia fingir que não viu e gravar uma ação que ficasse antes da perda.
//
// Duas propriedades de que o resto depende, e que os ensaios conferem:
//   - um registro que viu todos os outros fica sempre no fim: escrever não rearruma nada;
//   - ordenar só um começo da lista dá esse mesmo começo: confirmar aos pedaços não muda a ordem.

/** Até onde: `n` registros de `w`. */
export type Ponta = readonly [w: string, n: number];
export type Entrada = {
  readonly w: string;
  /** Posição no registro da pessoa, a partir de zero. */
  readonly i: number;
  readonly ts: number;
  readonly deps: readonly Ponta[];
  readonly valor: Buffer;
  /** De quem age sobre os outros, a posição do cargo mais alto. `null`: mensagem, presença. */
  autoridade: string | null;
  /** Quem assina, e se é uma ação sobre os outros. Lido uma vez só. */
  acao?: { readonly autor: string; readonly manda: boolean } | null;
  /** A assinatura já foi conferida: quem muda de lugar na ordem não a confere de novo. */
  assinada?: boolean;
};

const FIXO = 11;
const DEP = 36;

/** versão (1) | hora (8) | quantas deps (2) | (registro (32) | até onde (4))… | conteúdo */
export function codifica(ts: number, deps: readonly Ponta[], valor: Uint8Array): Buffer {
  const b = Buffer.alloc(FIXO + deps.length * DEP + valor.length);
  b[0] = 1;
  b.writeDoubleBE(ts, 1);
  b.writeUInt16BE(deps.length, 9);
  let o = FIXO;
  for (const [w, n] of deps) { b.write(w, o, 'hex'); b.writeUInt32BE(n, o + 32); o += DEP; }
  b.set(valor, o);
  return b;
}

/** Nunca falha: um bloco que não se lê vale como um registro vazio, igual em todos os computadores. */
export function decodifica(w: string, i: number, b: Buffer): Entrada {
  const n = b.length >= FIXO && b[0] === 1 ? b.readUInt16BE(9) : -1;
  const fim = FIXO + n * DEP;
  if (n < 0 || b.length < fim) return { w, i, ts: 0, deps: [], valor: Buffer.alloc(0), autoridade: null };
  const ts = Math.floor(b.readDoubleBE(1));
  const deps: Ponta[] = [];
  for (let o = FIXO; o < fim; o += DEP) deps.push([b.toString('hex', o, o + 32), b.readUInt32BE(o + 32)]);
  return { w, i, ts: ts > 0 && ts <= Number.MAX_SAFE_INTEGER ? ts : 0, deps, valor: b.subarray(fim), autoridade: null };
}

const porHora = (a: Entrada, b: Entrada): number => a.ts - b.ts || (a.w < b.w ? -1 : a.w > b.w ? 1 : a.i - b.i);
const porAutoridade = (a: Entrada, b: Entrada): number => (a.autoridade! > b.autoridade! ? -1 : a.autoridade! < b.autoridade! ? 1 : porHora(a, b));

/** Uma fila em que sai sempre o menor. */
function fila(v: readonly Entrada[]): { poe(k: number): void; tira(): number | undefined } {
  const h: number[] = [];
  const antes = (a: number, b: number): boolean => porHora(v[a]!, v[b]!) < 0;
  return {
    poe(k) {
      let i = h.push(k) - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (!antes(h[i]!, h[p]!)) break; [h[i], h[p]] = [h[p]!, h[i]!]; i = p; }
    },
    tira() {
      const topo = h[0];
      const ultimo = h.pop();
      if (h.length === 0 || ultimo === undefined) return topo;
      h[0] = ultimo;
      for (let i = 0; ;) {
        const [e, d] = [2 * i + 1, 2 * i + 2];
        let m = i;
        if (e < h.length && antes(h[e]!, h[m]!)) m = e;
        if (d < h.length && antes(h[d]!, h[m]!)) m = d;
        if (m === i) return topo;
        [h[i], h[m]] = [h[m]!, h[i]!];
        i = m;
      }
    },
  };
}

export function ordena(v: readonly Entrada[]): Entrada[] {
  const onde = new Map<string, number>();
  v.forEach((x, k) => onde.set(`${x.w}/${x.i}`, k));
  // O que vem antes de cada um. Do que não está aqui (já confirmado, ou de um registro que parou) não se espera nada.
  const antes: number[][] = v.map((x) => {
    const r: number[] = [];
    const eu = onde.get(`${x.w}/${x.i - 1}`);
    if (eu !== undefined) r.push(eu);
    for (const [w, n] of x.deps) { const k = onde.get(`${w}/${n - 1}`); if (k !== undefined) r.push(k); }
    return r;
  });
  const depois: number[][] = v.map(() => []);
  antes.forEach((a, k) => { for (const x of a) depois[x]!.push(k); });
  const saiu = new Uint8Array(v.length);
  const marca = new Int32Array(v.length);
  let vez = 0;
  const r: Entrada[] = [];
  const sai = (k: number): void => { saiu[k] = 1; r.push(v[k]!); };

  /** `grupo` já traz tudo o que os dele viram e ainda não saiu. `chefes`: as ações dele, da maior autoridade para a menor. */
  const resolve = (grupo: readonly number[], chefes: readonly number[]): void => {
    for (const d of chefes) {
      if (saiu[d] === 1) continue;
      const m = ++vez;
      const viu: number[] = [];
      const pilha = [d];
      marca[d] = m;
      while (pilha.length > 0) for (const x of antes[pilha.pop()!]!) if (saiu[x] === 0 && marca[x] !== m) { marca[x] = m; viu.push(x); pilha.push(x); }
      if (viu.length > 0) { const dentro = chefes.filter((x) => x !== d && marca[x] === m); resolve(viu, dentro); }
      sai(d);
    }
    const faltam = new Map<number, number>();
    const pronta = fila(v);
    for (const k of grupo) {
      if (saiu[k] === 1) continue;
      let n = 0;
      for (const x of antes[k]!) if (saiu[x] === 0) n++;
      faltam.set(k, n);
      if (n === 0) pronta.poe(k);
    }
    for (let k = pronta.tira(); k !== undefined; k = pronta.tira()) {
      sai(k);
      for (const x of depois[k]!) { const n = faltam.get(x); if (n === undefined) continue; faltam.set(x, n - 1); if (n === 1) pronta.poe(x); }
    }
  };
  const todos = v.map((_, k) => k);
  resolve(todos, todos.filter((k) => v[k]!.autoridade !== null).sort((a, b) => porAutoridade(v[a]!, v[b]!)));
  // Registros que se citam em círculo não passam de quem confere; se passarem, ainda assim todos os ordenam igual.
  if (r.length < v.length) for (const k of todos.filter((x) => saiu[x] === 0).sort((a, b) => porHora(v[a]!, v[b]!))) sai(k);
  return r;
}
