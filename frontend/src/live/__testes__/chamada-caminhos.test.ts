/**
 * Chamadas inteiras por caminhos sorteados, em salas e em conversas diretas: gente que entra, sai, some e volta, redes que
 * caem, núcleos que morrem, recados que se perdem, se atrasam, se repetem e se cruzam. Quando tudo assenta, todos se ouvem,
 * e cada câmera e cada tela é vista, ou não, como deve ser.
 *
 * `VITE_SEMENTE` e `VITE_CHAMADAS` escolhem outras, e a semente de uma falha a repete; `VITE_PERDA` fixa quantos recados em
 * cem se perdem.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ate, Fluxo, passa, Trilha, type Direto } from "../../testes/ligacaoDeMentira";
import { Sala, type Pessoa } from "../../testes/salaDeMentira";

const ASSENTA_MS = 8_000;
const NOMES = ["ana", "bia", "caio", "duda"] as const;
const PRIMEIRA = Number(import.meta.env["VITE_SEMENTE"] ?? 1);
const QUANTAS = Number(import.meta.env["VITE_CHAMADAS"] ?? 40);
const PERDA = import.meta.env["VITE_PERDA"] === undefined ? null : Number(import.meta.env["VITE_PERDA"]);

function sorteio(semente: number) {
  let s = semente >>> 0;
  const n = (ate: number): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * ate);
  };
  return { n, vez: (porCento: number) => n(100) < porCento, um: <T,>(de: readonly T[]): T => de[n(de.length)]! };
}

/** `VITE_FALA=1`: a história de uma falha traz também cada recado e o que o motor da voz registrou. */
const FALA = import.meta.env["VITE_FALA"] === "1";
let fala: ((o: string) => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("MediaStream", Fluxo);
  vi.spyOn(console, "log").mockImplementation((...o) => fala?.(o.join(" ")));
});
afterEach(() => vi.useRealTimers());

async function chamada(semente: number): Promise<number> {
  const s = sorteio(semente);
  const diario: string[] = [];
  const desde = Date.now();
  const anota = (o: string): void => void diario.push(`${((Date.now() - desde) / 1000).toFixed(1)} ${o}`);
  const direta = s.vez(35);
  const sala = new Sala({ direta, deFora: s.vez(50) });
  if (FALA) {
    fala = anota;
    sala.aoContar = (p, o) => anota(`   ${p.nome} mostra ${o}`);
  }
  const nomes = NOMES.slice(0, direta ? 2 : 2 + s.n(3));
  const pessoas = new Map<string, Pessoa>(nomes.map((nome) => [nome, sala.pessoa(nome)]));
  const pares = nomes.flatMap((a, i) => nomes.slice(i + 1).map((b) => [a, b] as const));
  const caminho = (): Direto => s.um(["casa", "internet", "internet", "nada", "nada"]);
  for (const [a, b] of pares) {
    const como = caminho();
    anota(`${a}+${b}: ${como}`);
    sala.internet.direto(a, b, como);
  }
  sala.abertos = nomes.filter(() => s.vez(60));
  const [perda, base, varia] = [PERDA ?? s.um([0, 5, 20]), s.um([5, 40, 150]), s.um([5, 60, 300])];
  sala.fio = (r) => {
    const chega = s.vez(perda) ? [] : s.vez(5) ? [base + s.n(varia), base + s.n(varia * 3)] : [base + s.n(varia)];
    const { de: dela, para, n } = r.corpo;
    if (FALA) anota(`   ${r.de}→${r.para} ${r.tipo} ${n ?? ""} de ${String(dela).slice(-5)} para ${String(para).slice(-5)} em ${chega.join()}`);
    return chega;
  };
  sala.internet.perde = () => s.vez(3);
  for (const nome of nomes) if (s.vez(15)) sala.internet.semSaida.add(nome);
  anota(`${direta ? "direta" : "sala"} perda ${perda}% atraso ${base}+${varia} abertos ${sala.abertos.join()} calados ${[...sala.internet.semSaida].join()}`);

  const de = (nome: string): Pessoa => pessoas.get(nome)!;
  const dentro = new Set<string>();
  const [soltos, mortos] = [new Set<string>(), new Set<string>()];
  const entra = (nome: string): void => {
    if (mortos.has(nome)) return;
    dentro.add(nome);
    de(nome).entra().catch((e: Error) => anota(`${nome} não entrou: ${e.message}`));
  };
  const solta = (a: string, b: string, ligados: boolean): void => {
    if (ligados) soltos.delete(`${a}+${b}`);
    else soltos.add(`${a}+${b}`);
    sala.uniduni(de(a), de(b), ligados);
  };
  const acontece: Array<[string, () => void]> = [];
  for (const nome of nomes) {
    acontece.push(
      [`${nome} entra ou sai`, () => {
        if (mortos.has(nome) || !dentro.has(nome)) return entra(nome);
        dentro.delete(nome);
        void de(nome).sai();
      }],
      [`${nome} entra de novo`, () => entra(nome)],
      [`${nome} some`, () => {
        if (mortos.has(nome) || !dentro.has(nome)) return;
        mortos.add(nome);
        dentro.delete(nome);
        sala.some(de(nome));
        setTimeout(() => {
          anota(`${nome} volta`);
          const { diz } = de(nome);
          mortos.delete(nome);
          pessoas.set(nome, sala.pessoa(nome));
          de(nome).diz = { ...diz, cameraOn: false, muted: false, sharing: false };
          entra(nome);
        }, 300 + s.n(s.um([2_000, 40_000])));
      }],
      [`${nome}: câmera`, () => {
        if (!mortos.has(nome)) void de(nome).camera(de(nome).diz.cameraOn ? null : new Trilha("video", `câmera de ${nome}`));
      }],
      [`${nome}: mudo`, () => { if (!mortos.has(nome)) de(nome).muda(!de(nome).diz.muted); }],
      [`${nome}: rede`, () => {
        if (mortos.has(nome) || sala.internet.semRede.has(nome)) return;
        sala.rede(de(nome), false);
        setTimeout(() => sala.rede(de(nome), true), 200 + s.n(s.um([3_000, 24_000])));
      }],
      [`${nome}: tela`, () => {
        if (!mortos.has(nome)) void de(nome).apresenta(de(nome).tela === null ? new Trilha("video", `tela de ${nome}`) : null);
      }],
      [`${nome}: outro microfone`, () => void de(nome).malha.trocarMicrofone().catch(() => undefined)],
      [`${nome}: núcleo`, () => { if (!mortos.has(nome)) sala.morreNucleo(de(nome), s.um([300, 1_500, 12_000])); }],
    );
  }
  for (const [a, b] of pares) {
    acontece.push(
      [`${a}+${b}: Uniduni`, () => solta(a, b, soltos.has(`${a}+${b}`))],
      [`${a}+${b}: outro caminho`, () => {
        const como = caminho();
        anota(como);
        sala.internet.direto(a, b, como);
      }],
    );
  }

  for (const nome of nomes) if (s.vez(80)) setTimeout(() => entra(nome), s.n(s.um([1, 3_000])));
  const fim = Date.now() + 5_000 + s.n(50_000);
  while (Date.now() < fim) {
    await passa(s.n(s.um([50, 1_000, 6_000])));
    const [oQue, faz] = s.um(acontece);
    anota(oQue);
    faz();
  }

  // Quem estava voltando chega, as redes voltam, e cada par tem ao menos alguém ligado aos dois.
  const { semRede, semNucleo } = sala.internet;
  await ate("todos de volta", () => mortos.size + semRede.size + semNucleo.size === 0, 60_000);
  for (const nome of nomes) if (!dentro.has(nome)) entra(nome);
  const ajuda = nomes.length > 2 && s.vez(50) ? s.um(pares) : null;
  for (const [a, b] of pares) solta(a, b, ajuda?.[0] !== a || ajuda[1] !== b);
  anota(`calma${ajuda === null ? "" : `, ${ajuda.join("+")} pela ajuda`}`);
  // O último acontecimento ainda se faz sentir: entre duas pessoas caladas, só o navegador nota que o caminho acabou.
  await passa(ASSENTA_MS);

  const falta = (): string[] =>
    nomes.flatMap((n) =>
      nomes.filter((m) => m !== n).flatMap((m) => {
        const [eu, ela] = [de(n), de(m)];
        return [
          ...(eu.ouve(ela) === ela.diz.muted ? [`${n} ${ela.diz.muted ? "ainda ouve" : "não ouve"} ${m}`] : []),
          ...(ela.diz.cameraOn && !eu.ve(ela) ? [`${n} não vê ${m}`] : []),
          // Pelo computador de quem ajuda a tela não vai.
          ...(ela.tela !== null && !ela.malha.viaAjuda(eu.chave) && !eu.ve(ela, "tela") ? [`${n} não vê a tela de ${m}`] : []),
          ...(ela.tela !== null && ela.malha.viaAjuda(eu.chave) && eu.ve(ela, "tela") ? [`a tela de ${m} vai a ${n} pela ajuda`] : []),
          // Sem lista, quem diz que a imagem acabou é a ligação.
          ...(direta && !ela.diz.cameraOn && eu.mostra(ela) ? [`${n} ainda mostra ${m}`] : []),
          ...(direta && ela.tela === null && eu.mostra(ela, "tela") ? [`${n} ainda mostra a tela de ${m}`] : []),
          ...(eu.estados.get(m) === "connected" ? [] : [`${n} diz ${eu.estados.get(m)} de ${m}`]),
        ];
      }),
    );
  const confere = (oQue: string, sobra: readonly string[]): void => {
    if (sobra.length > 0) throw new Error(`semente ${semente}: ${oQue}: ${sobra.join("; ")}\n${diario.join("\n")}`);
  };
  // Sem recado perdido, já assentou. Com um em cada cinco, uma troca pode ter de recomeçar mais de uma vez.
  const limite = perda === 0 ? 1_000 : perda * 1_500;
  const levou = await ate("todos se ouvem", () => falta().length === 0, limite).catch(() => {
    if (FALA) console.error(diario.join("\n"));
    confere(`em ${limite} ms`, falta());
    return 0;
  });
  anota("todos se ouvem");
  // E continua assim, sem uma ligação a mais aberta.
  const historias = nomes.map((n) => de(n).historia.length);
  await passa(8_000);
  if (FALA) console.error(diario.join("\n"));
  confere("logo depois", falta());
  confere("não parou quieto", nomes.flatMap((n, i) => de(n).historia.slice(historias[i]).map((h) => `${n}: ${h}`)));
  confere("ligações a mais", nomes.filter((n) => sala.internet.de(n).length !== nomes.length - 1));
  confere("o navegador recusaria", sala.internet.recusas);

  for (const nome of nomes) await de(nome).sai();
  await passa(100);
  confere("ficou aberta depois de sair", [...sala.internet.pcs.values()].map((pc) => pc.dono));
  sala.fecha();
  return ASSENTA_MS + levou;
}

it(`${QUANTAS} chamadas sorteadas a partir da semente ${PRIMEIRA}`, { timeout: 120_000 }, async () => {
  const levaram: Array<readonly [ms: number, semente: number]> = [];
  const erros: string[] = [];
  for (let i = 0; i < QUANTAS; i++) {
    await chamada(PRIMEIRA + i).then((ms) => levaram.push([ms, PRIMEIRA + i]), (e: Error) => erros.push(e.message));
    vi.clearAllTimers();
  }
  if (import.meta.env["VITE_CHAMADAS"] !== undefined) {
    levaram.sort((a, b) => b[0] - a[0]);
    const piores = levaram.slice(0, 12).map(([ms, x]) => `${ms}(${x})`).join(" ");
    console.error(`erros ${erros.length} de ${QUANTAS}; mais demoradas ${piores}; meio ${levaram[levaram.length >> 1]?.[0]}`);
  }
  expect(erros.slice(0, 2).join("\n\n")).toBe("");
});
