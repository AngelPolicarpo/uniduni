import type { StatusBannerTone } from "../../components/ui/StatusBanner";
import type { Community, HostStatus, Member, SearchMemberHit, SearchPartialReason } from "../../domain/types";
import { handleDaChave } from "../../lib/handle";
import { normalize } from "../../lib/normalize";
import { textoSemMarcacao } from "../../live/markdown";
import { rotuloDoMembro } from "../../store/communityStore";

/**
 * Tipos da busca real de §23.1 (`query.search` sobre o FTS do núcleo).
 *
 * O motor client-side foi embora: a fonte é o índice do `view.db`, que enxerga
 * TODO o log interpretado — não só a janela de 50 mensagens carregada na tela.
 * Aqui ficam as regras do painel que não precisam de tela: filtros, trecho e destaque do
 * casamento, quem casa com o texto e o aviso de lista incompleta. Os tipos de resultado moram
 * em `domain/types.ts`.
 */

/** §14 — top ~20 por grupo, com "ver todos" expandindo as mensagens in-line. */
export const RESULTS_PER_GROUP = 20;

/**
 * O teto de `limitPerGroup` em §23.1 (`SEARCH_MAX_LIMIT_PER_GROUP` no núcleo). É até onde
 * "Ver todos" expande — pedir mais é recusado lá e devolveria o mesmo 100.
 */
export const RESULTS_MAX_PER_GROUP = 100;

export type DateFilter = "today" | "7d" | "30d";
export type KindFilter = "attachment" | "link" | "pinned";

export interface SearchFilters {
  authorId?: string;
  channelId?: string;
  date?: DateFilter;
  kind?: KindFilter;
}

export function hasFilters(filters: SearchFilters): boolean {
  return Object.values(filters).some((value) => value !== undefined);
}

const PALAVRAS = /[\p{L}\p{N}]+/gu;

/**
 * As palavras que o núcleo procura (§23.1): sem acento, sem pontuação e sem as de uma letra só.
 * Vazia com algo digitado, a busca ainda não tem o que procurar.
 */
export function palavrasDaBusca(query: string): string[] {
  return (normalize(query).match(PALAVRAS) ?? []).filter((palavra) => palavra.length > 1);
}

/** Um pedaço do trecho do resultado: casou com a busca, ou não. */
export interface TrechoDestacado {
  text: string;
  match: boolean;
}

/**
 * Normaliza mantendo o mapa de volta ao texto ORIGINAL.
 *
 * `normalize` pode encurtar o texto — "e" seguido de acento combinante (NFD) vira
 * uma unidade só —, e fatiar o original com um índice calculado sobre o
 * normalizado deslocava o `<mark>` para o lado. O mapa diz, para cada posição
 * normalizada, onde ela começa no original.
 */
function normalizadoComMapa(text: string): { plano: string; posicoes: number[] } {
  let plano = "";
  const posicoes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const pedaco = normalize(text[i]!);
    for (let k = 0; k < pedaco.length; k += 1) posicoes.push(i);
    plano += pedaco;
  }
  posicoes.push(text.length);
  return { plano, posicoes };
}

type Marca = [inicio: number, fim: number];

/**
 * Onde a mensagem casou, em posições do texto normalizado. A regra é a do `MATCH` de §23.1:
 * cada palavra inteira, e a última pelo começo. Destacar qualquer pedaço acendia o "es" no
 * meio de "cartazes" numa busca que tinha achado "essa".
 */
function marcasDasPalavras(plano: string, query: string): Marca[] {
  const palavras = palavrasDaBusca(query);
  const ultima = palavras.at(-1);
  if (ultima === undefined) return [];
  const marcas: Marca[] = [];
  for (const achada of plano.matchAll(PALAVRAS)) {
    if (palavras.includes(achada[0])) marcas.push([achada.index, achada.index + achada[0].length]);
    else if (achada[0].startsWith(ultima)) marcas.push([achada.index, achada.index + ultima.length]);
  }
  return marcas;
}

function fatiar(text: string, marcar: (plano: string) => Marca[]): TrechoDestacado[] {
  const { plano, posicoes } = normalizadoComMapa(text);
  const trechos: TrechoDestacado[] = [];
  let cursor = 0;
  for (const [de, ate] of marcar(plano)) {
    const inicio = posicoes[de] ?? text.length;
    const fim = posicoes[ate] ?? text.length;
    if (inicio > cursor) trechos.push({ text: text.slice(cursor, inicio), match: false });
    trechos.push({ text: text.slice(inicio, fim), match: true });
    cursor = fim;
  }
  if (cursor < text.length) trechos.push({ text: text.slice(cursor), match: false });
  return trechos;
}

/** Divide o texto de uma mensagem nos trechos que casaram, para destacá-los no resultado. */
export function destacarCasamentos(text: string, query: string): TrechoDestacado[] {
  return fatiar(text, (plano) => marcasDasPalavras(plano, query));
}

/** Idem para nome de canal, nome de pessoa e identificador, que casam por qualquer pedaço. */
export function destacarNome(text: string, query: string): TrechoDestacado[] {
  const agulha = normalize(query.trim());
  return fatiar(text, (plano) => {
    const inicio = agulha === "" ? -1 : plano.indexOf(agulha);
    return inicio === -1 ? [] : [[inicio, inicio + agulha.length]];
  });
}

/** Quanto do texto vem antes da palavra achada, e o máximo que a linha recebe. */
const CONTEXTO_ANTES = 40;
const TRECHO_MAXIMO = 240;

/**
 * O pedaço da mensagem que o resultado mostra: sem a marcação e com a palavra achada à vista.
 *
 * O `snippet` do núcleo não serve: vem vazio na busca só por filtros, traz crases e asteriscos,
 * e pode recortar em volta de outra palavra.
 */
export function trechoDaMensagem(content: string, query: string): string {
  const texto = textoSemMarcacao(content);
  const { plano, posicoes } = normalizadoComMapa(texto);
  const achada = posicoes[marcasDasPalavras(plano, query)[0]?.[0] ?? 0] ?? 0;
  if (achada <= CONTEXTO_ANTES) return texto.slice(0, TRECHO_MAXIMO);
  const espaco = texto.indexOf(" ", achada - CONTEXTO_ANTES);
  const inicio = espaco === -1 || espaco >= achada ? achada : espaco + 1;
  return `…${texto.slice(inicio, inicio + TRECHO_MAXIMO)}`;
}

/** Quem o resultado mostra. Sem `membro`, a lista de membros ainda não conhece a pessoa. */
export interface PessoaAchada {
  identityId: string;
  nome: string;
  handle: string;
  membro?: Member;
}

/** Uma pessoa se acha pelo apelido, pelo nome ou pelo identificador. `agulha` já normalizada. */
export function pessoaCasa(
  membro: Pick<Member, "nickname" | "displayName" | "handle">,
  agulha: string,
): boolean {
  return [membro.nickname, membro.displayName, membro.handle].some(
    (texto) => texto !== undefined && normalize(texto).includes(agulha),
  );
}

/**
 * As pessoas que casam com o texto: as que o núcleo achou, mais as que a lista de membros sabe
 * achar. `query.search` procura só no apelido, ou no nome de quem não tem apelido: quem buscava
 * por `@k3f9`, ou pelo nome de alguém que usa apelido, não achava ninguém.
 */
export function pessoasDaBusca(
  achadas: readonly SearchMemberHit[],
  membros: readonly Member[],
  query: string,
): PessoaAchada[] {
  if (palavrasDaBusca(query).length === 0) return [];
  const agulha = normalize(query.trim());
  const doNucleo = new Map(achadas.map((achada) => [achada.identityId, achada]));

  const pessoas: PessoaAchada[] = [];
  for (const membro of membros) {
    if (!doNucleo.delete(membro.identityId) && !pessoaCasa(membro, agulha)) continue;
    pessoas.push({ identityId: membro.identityId, nome: rotuloDoMembro(membro), handle: membro.handle, membro });
  }
  for (const achada of doNucleo.values())
    pessoas.push({
      identityId: achada.identityId,
      nome: rotuloDoMembro(achada),
      handle: handleDaChave(achada.identityId) ?? "",
    });

  // Quem começa pelo que foi digitado vem antes; o resto, em ordem alfabética.
  const comeca = (pessoa: PessoaAchada) => (normalize(pessoa.nome).startsWith(agulha) ? 0 : 1);
  return pessoas.sort(
    (a, b) => comeca(a) - comeca(b) || a.nome.localeCompare(b.nome, "pt-BR") || a.handle.localeCompare(b.handle),
  );
}

const SO_O_QUE_ESTA_AQUI = "Buscando só no histórico salvo neste computador";

/**
 * Por que a lista pode estar incompleta (§14.5, §23.1), dito a quem procura.
 *
 * O núcleo dá uma causa só, e a de um host que caiu depois de ter respondido chega como
 * `stalled`: quem diz o que aconteceu é o estado da ligação. Com o host em outra versão ele está
 * conectado (B15), e com as cópias divergentes o que falta é uma escolha (B70).
 */
export function avisoDaBusca(
  motivo: SearchPartialReason,
  hostStatus: HostStatus,
  community: Pick<Community, "name" | "endedAt" | "removedReason">,
): { tone: StatusBannerTone; texto: string } {
  if (motivo === "partial-interpretation")
    return {
      tone: "degraded",
      texto:
        "Parte do histórico foi escrita por uma versão mais nova do Uniduni e fica fora da busca até você atualizar.",
    };
  if (community.endedAt !== undefined)
    return { tone: "offline", texto: `${SO_O_QUE_ESTA_AQUI}. Esta comunidade foi encerrada.` };
  if (community.removedReason !== undefined)
    return { tone: "offline", texto: `${SO_O_QUE_ESTA_AQUI}. Você não participa mais desta comunidade.` };
  if (hostStatus === "forked")
    return {
      tone: "degraded",
      texto: `${SO_O_QUE_ESTA_AQUI}. As cópias desta comunidade divergiram e esperam uma escolha.`,
    };
  if (hostStatus === "incompatible")
    return {
      tone: "degraded",
      texto: `${SO_O_QUE_ESTA_AQUI}. Você e quem hospeda usam versões diferentes do Uniduni.`,
    };
  if (motivo === "catching-up")
    return {
      tone: "reconnecting",
      texto: "O histórico desta comunidade ainda está chegando. Podem aparecer mais resultados daqui a pouco.",
    };
  if (hostStatus === "connecting" || hostStatus === "reconnecting")
    return { tone: "reconnecting", texto: `${SO_O_QUE_ESTA_AQUI}. Conectando a ${community.name}…` };
  if (hostStatus === "offline")
    return { tone: "offline", texto: `${SO_O_QUE_ESTA_AQUI} — ${community.name} está offline` };
  return {
    tone: "degraded",
    texto: "Parte do histórico ainda não chegou a este computador. Pode haver mais resultados.",
  };
}

/**
 * Uma lista por grupo, e não uma só envolvendo os três: o botão "Ver todos" mora dentro da
 * seção de mensagens, e uma `listbox` só admite `option`/`group` como filhos. Três listas
 * rotuladas deixam o botão fora de todas elas sem mover nada na tela — e o campo aponta
 * apenas as listas visíveis, porque `aria-controls` aceita lista de ids.
 */
export const LISTAS_IDS = ["busca-mensagens", "busca-canais", "busca-membros"] as const;

/** Um id por posição achatada — é o que o `aria-activedescendant` do campo aponta. */
export function opcaoId(indice: number): string {
  return `resultado-da-busca-${indice}`;
}
