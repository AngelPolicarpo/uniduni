/**
 * Escrever no campo por código (§6, barra do composer · §8.6).
 *
 * O que se afirma: a marca entra e sai pelo mesmo comando, a seleção fica no texto, e o que vai ao
 * log mantém o recuo de quem escreveu. As marcas aqui são as que `live/markdown.ts` entende: nada
 * atravessa quebra de linha.
 */

import { describe, expect, it } from "vitest";
import { analisarMarkdown } from "../../../live/markdown";
import { alternarMarca, conteudoDaMensagem } from "../edicaoDoCampo";
import type { Marca } from "../edicaoDoCampo";

/** `[` e `]` marcam a seleção; `|`, o cursor. */
function aplicar(comSelecao: string, marca: Marca): string {
  const cursor = comSelecao.indexOf("|");
  const inicio = cursor === -1 ? comSelecao.indexOf("[") : cursor;
  const fim = cursor === -1 ? comSelecao.indexOf("]") - 1 : cursor;
  const texto = comSelecao.replace(/[[\]|]/g, "");
  const t = alternarMarca(texto, inicio, fim, marca);
  const novo = texto.slice(0, t.inicio) + t.novo + texto.slice(t.fim);
  const [a, b] = t.selecao;
  return a === b
    ? `${novo.slice(0, a)}|${novo.slice(a)}`
    : `${novo.slice(0, a)}[${novo.slice(a, b)}]${novo.slice(b)}`;
}

describe("alternarMarca", () => {
  it("põe a marca em volta da seleção e deixa o texto selecionado", () => {
    expect(aplicar("levar [toalhas] hoje", "**")).toBe("levar **[toalhas]** hoje");
  });

  it("o mesmo comando tira, com a marca fora ou dentro da seleção", () => {
    expect(aplicar("levar **[toalhas]** hoje", "**")).toBe("levar [toalhas] hoje");
    expect(aplicar("levar [**toalhas**] hoje", "**")).toBe("levar [toalhas] hoje");
  });

  it("negrito e itálico convivem: tirar um não leva o outro", () => {
    expect(aplicar("**[a]**", "*")).toBe("***[a]***");
    expect(aplicar("***[a]***", "*")).toBe("**[a]**");
    expect(aplicar("***[a]***", "**")).toBe("*[a]*");
  });

  it("o espaço das pontas fica fora da marca", () => {
    expect(aplicar("levar[ toalhas ]hoje", "**")).toBe("levar **[toalhas]** hoje");
  });

  it("sem seleção abre o par; no par vazio desfaz; no fim do par, sai dele", () => {
    expect(aplicar("oi |", "**")).toBe("oi **|**");
    expect(aplicar("oi **|**", "**")).toBe("oi |");
    expect(aplicar("oi **sim|**", "**")).toBe("oi **sim**|");
  });

  it("várias linhas: cada uma ganha a sua, porque a marca não atravessa a quebra", () => {
    const novo = aplicar("[um\n\n  dois]", "**");
    expect(novo).toBe("[**um**\n\n  **dois**]");
    expect(aplicar(novo, "**")).toBe("[um\n\n  dois]");
    const nos = analisarMarkdown("**um**\n\n  **dois**");
    expect(nos.filter((n) => n.t === "negrito")).toHaveLength(2);
  });

  it("várias linhas de código viram um bloco, na própria linha", () => {
    const novo = aplicar("veja [a()\nb()] aí", "`");
    expect(novo).toBe("veja \n```\n[a()\nb()]\n```\n aí");
    expect(analisarMarkdown("veja \n```\na()\nb()\n```\n aí").some((n) => n.t === "bloco")).toBe(true);
  });
});

describe("conteudoDaMensagem — o que vai ao log", () => {
  it("o recuo da primeira linha fica; o fim e as linhas vazias do topo saem", () => {
    expect(conteudoDaMensagem("    if (x) {\n      y()\n    }  \n")).toBe("    if (x) {\n      y()\n    }");
    expect(conteudoDaMensagem("\n  \n  oi")).toBe("  oi");
  });

  it("só espaço não é mensagem", () => {
    expect(conteudoDaMensagem("  \n\n ")).toBe("");
  });
});
