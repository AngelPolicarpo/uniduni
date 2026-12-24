import { useCampoRascunho } from "../../store/rascunhos";
import { useId, useMemo, useState } from "react";
import type { RefObject } from "react";
import { escapeRegExp } from "../../lib/text";
import {
  filterMentionCandidates,
  mentionToken,
  useMentionCandidates,
} from "./mentions";
import type { MentionCandidate } from "./mentions";
import { trocarTrecho } from "./edicaoDoCampo";

/** O que pode vir colado antes do `@`: abertura de trecho, ou a marca de negrito e itálico. */
const ANTES_DA_MENCAO = /[\s([{"'«“‘*]/;

/** Um pedaço do texto no espelho do composer: menção confirmada ou não. */
export interface MentionSegment {
  text: string;
  isMention: boolean;
}

/**
 * O texto cortado nas menções. O realce e o envio usam este mesmo corte: o que aparece marcado no
 * campo é exatamente quem será avisado.
 *
 * Um token só é menção onde ele é a PALAVRA inteira: `@Dan` dentro de `@Danilo` não é o Dan. Sem
 * esta borda, escolher `@Dan` e continuar digitando `ilo` avisava o Dan de uma mensagem que não
 * fala dele (§9, 2.1.1: quem é mencionado é dado, não adivinhação).
 */
export function partirPorMencoes(texto: string, tokens: readonly string[]): MentionSegment[] {
  if (tokens.length === 0) return [{ text: texto, isMention: false }];
  // O mais longo primeiro: em "@Ana Torres", `@Ana` seria outra pessoa.
  const nomes = [...tokens].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
  const mencao = new RegExp(`(?<=^|${ANTES_DA_MENCAO.source})(${nomes})(?![\\p{L}\\p{N}_])`, "u");
  // Com um grupo só, o `split` alterna texto e menção.
  return texto.split(mencao).map((text, i) => ({ text, isMention: i % 2 === 1 }));
}

/**
 * Menção sendo digitada: o `@` precisa começar palavra, e espaço ou
 * pontuação encerram o filtro e fecham o dropdown (§9, 2.1.1).
 */
export function findMentionQuery(
  value: string,
  caret: number,
): { start: number; text: string } | null {
  const before = value.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at === -1) return null;
  if (at > 0 && !ANTES_DA_MENCAO.test(before[at - 1]!)) return null;

  const text = before.slice(at + 1);
  if (/[\s,.;:!?]/.test(text)) return null;
  return { start: at, text };
}

/**
 * Quem o `Enter` escolhe antes de a pessoa mexer na lista: quem alcança menos gente. `@everyone`
 * continua no topo (§9, 2.1.1), mas só nasce escolhido quando é o único resultado. Com o primeiro
 * da lista sempre selecionado, `@` seguido de `Enter` avisava a comunidade inteira sem querer.
 */
export function escolhaInicial(candidatos: MentionCandidate[]): MentionCandidate | undefined {
  return (
    candidatos.find((c) => c.kind === "member") ??
    candidatos.find((c) => c.kind === "role") ??
    candidatos[0]
  );
}

export interface ComposerMentionsParams {
  destino: string;
  communityId: string;
  /** §9 2.1 (emenda de 2026-12-11) — `@everyone` segue o `mention_everyone` deste canal. */
  channelId?: string;
  value: string;
  /** O campo: confirmar e apagar menção escrevem nele, e o texto volta por `value`. */
  campo: RefObject<HTMLTextAreaElement | null>;
}

/**
 * Toda a máquina de menção do composer (§9, 2.1.1): o que está sendo digitado
 * depois do `@`, quem já foi confirmado, o realce no espelho e as teclas que
 * pertencem ao dropdown.
 *
 * Vive fora do `Composer` porque é uma responsabilidade inteira e fechada: o
 * composer só precisa saber o que desenhar e se a tecla já foi consumida.
 */
export function useComposerMentions({
  destino,
  communityId,
  channelId,
  value,
  campo,
}: ComposerMentionsParams) {
  const candidates = useMentionCandidates(communityId, channelId);
  const listaId = useId();

  const [mentions, setMentions] = useCampoRascunho(destino, "mencoes");
  const [query, setQuery] = useState<{ start: number; text: string } | null>(
    null,
  );
  /**
   * Posição do `@` que o usuário fechou com `Esc`. Sem isso o dropdown
   * reabriria no `keyup` seguinte — e o próximo `Enter` confirmaria uma
   * menção em vez de enviar a mensagem.
   */
  const [dismissedStart, setDismissedStart] = useState<number | null>(null);
  /**
   * Guarda QUEM está selecionado, não a posição: alguém que fica online reordena a lista, e a
   * posição passaria a apontar para outra pessoa. Vale só para o filtro em que foi escolhido.
   */
  const [escolha, setEscolha] = useState<{ filtro: string; id: string } | null>(null);

  const visible = useMemo(
    () => (query ? filterMentionCandidates(candidates, query.text) : []),
    [candidates, query],
  );
  const selecionado =
    (escolha !== null && escolha.filtro === query?.text
      ? visible.find((c) => c.id === escolha.id)
      : undefined) ?? escolhaInicial(visible);

  function selecionar(candidate: MentionCandidate | undefined) {
    if (query && candidate) setEscolha({ filtro: query.text, id: candidate.id });
  }

  /** Trechos do texto que já são menção confirmada — pintados no espelho. */
  const segments = useMemo(
    () => partirPorMencoes(value, mentions.map((mention) => mention.token)),
    [value, mentions],
  );

  function syncQuery(next: string, caret: number) {
    const found = findMentionQuery(next, caret);
    if (found && found.start === dismissedStart) {
      // Mesma menção que o usuário já dispensou: segue como texto comum.
      setQuery(null);
      return;
    }
    if (dismissedStart !== null) setDismissedStart(null);
    setQuery(found);
  }

  function applyMention(candidate: MentionCandidate | undefined) {
    const el = campo.current;
    if (!el || !query || !candidate) return;

    const token = mentionToken(candidate);
    // Não se descarta a confirmação anterior do MESMO token: dois membros
    // homônimos produzem o mesmo `@Fulano`, e filtrar por token fazia a segunda
    // escolha apagar a primeira — só uma das duas pessoas era notificada. Cada
    // confirmação vira uma entrada, e o envio casa por ocorrência.
    setMentions((prev) => [...prev, { token, id: candidate.id }]);
    trocarTrecho(el, query.start, el.selectionStart, `${token} `);
    setQuery(null);
  }

  /**
   * Ids das menções que sobreviveram até o texto enviado (§9, 2.1.1).
   *
   * Casa por OCORRÊNCIA, não por "o texto contém": um token confirmado duas vezes (dois
   * homônimos) leva os dois ids só se aparecer duas vezes no texto.
   */
  function mentionIdsIn(content: string): string[] {
    const noTexto = partirPorMencoes(content, mentions.map((mention) => mention.token))
      .filter((pedaco) => pedaco.isMention)
      .map((pedaco) => pedaco.text);
    const ids: string[] = [];
    for (const { token, id } of mentions) {
      const i = noTexto.indexOf(token);
      if (i === -1) continue;
      noTexto.splice(i, 1);
      if (!ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  function reset() {
    setMentions([]);
    setQuery(null);
    // O Esc de uma mensagem não pode calar o autocomplete da SEGUINTE: o índice
    // memorizado é do texto que acabou de ir embora, e um `@` na mesma posição
    // do composer vazio nascia bloqueado.
    setDismissedStart(null);
  }

  /** As teclas que pertencem à menção. A que ela consome sai com `preventDefault`. */
  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (query && selecionado) {
      // ↑/↓ dão a volta; Tab equivale a Enter (§9, 2.1.1).
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const passo = event.key === "ArrowDown" ? 1 : visible.length - 1;
        selecionar(visible[(visible.indexOf(selecionado) + passo) % visible.length]);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        applyMention(selecionado);
        return;
      }
    }

    if (query && event.key === "Escape") {
      // Fecha mantendo o "@" e o texto já digitado como texto comum.
      event.preventDefault();
      setDismissedStart(query.start);
      setQuery(null);
      return;
    }

    // Um único Backspace apaga a menção inteira, não caractere a caractere.
    if (event.key === "Backspace" && !event.shiftKey) {
      const el = event.currentTarget;
      if (el.selectionStart === el.selectionEnd) {
        const before = value.slice(0, el.selectionStart);
        // `applyMention` deixa o cursor DEPOIS do espaço que segue o token; sem
        // contar esse espaço, o primeiro Backspace só apagava o espaço e a
        // menção só sumia no segundo toque.
        const comEspaco = before.endsWith(" ") ? 1 : 0;
        const semEspaco = comEspaco === 1 ? before.slice(0, -1) : before;
        const hit = mentions.find((mention) => semEspaco.endsWith(mention.token));
        if (hit) {
          event.preventDefault();
          trocarTrecho(el, el.selectionStart - hit.token.length - comEspaco, el.selectionStart, "");
          setMentions((prev) => {
            // Só UMA confirmação daquele token sai — homônimos são entradas
            // distintas, e apagar todas notificaria de menos.
            const indice = prev.findLastIndex((mention) => mention.token === hit.token);
            return indice === -1 ? prev : [...prev.slice(0, indice), ...prev.slice(indice + 1)];
          });
        }
      }
    }
  }

  return {
    query,
    visible,
    selecionado,
    selecionar,
    listaId,
    segments,
    syncQuery,
    fechar: () => setQuery(null),
    applyMention,
    mentionIdsIn,
    reset,
    handleKeyDown,
  };
}
