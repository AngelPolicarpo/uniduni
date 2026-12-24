/**
 * A allowlist de esquema de §15.6.1 (T-18) e o escopo fechado do markdown.
 *
 * O caso que importa não é o negrito: é o `javascript:` que NÃO pode virar âncora. Conteúdo
 * de mensagem é texto escrito por outra pessoa, e transformá-lo em markup clicável é
 * exatamente o que a regra proíbe.
 */

import { describe, expect, it } from "vitest";
import { analisarMarkdown, convitesDosNos, esquemaPermitido, textoSemMarcacao, type No } from "../markdown";

const tipos = (nos: No[]): string[] => nos.map((n) => n.t);

describe("allowlist de esquema (§15.6.1, T-18)", () => {
  it("aceita exatamente http, https e mailto", () => {
    expect(esquemaPermitido("http://exemplo.org")).toBe(true);
    expect(esquemaPermitido("https://exemplo.org")).toBe(true);
    expect(esquemaPermitido("mailto:ana@exemplo.org")).toBe(true);
  });

  it("recusa javascript:, data:, file: e ftp:", () => {
    for (const href of ["javascript:alert(1)", "data:text/html,<b>x", "file:///etc/passwd", "ftp://h/f"]) {
      expect(esquemaPermitido(href)).toBe(false);
    }
  });

  it("recusa o que o `URL` do runtime não analisa — normaliza, não lança", () => {
    expect(esquemaPermitido("://sem-esquema")).toBe(false);
    expect(esquemaPermitido("")).toBe(false);
  });

  it("um link de markdown com esquema fora da lista vira TEXTO, com o rótulo visível", () => {
    const nos = analisarMarkdown("veja [isto](javascript:alert(1))");
    expect(tipos(nos)).not.toContain("link");
    // Some seria pior: quem escreveu acharia que mandou algo que ninguém vê.
    expect(nos.map((n) => ("texto" in n ? n.texto : "")).join("")).toContain("isto");
  });

  it("um link de markdown http vira âncora com o href do parêntese", () => {
    const [, link] = analisarMarkdown("veja [isto](https://exemplo.org/a)");
    expect(link).toEqual({ t: "link", href: "https://exemplo.org/a", rotulo: "isto" });
  });

  it("URL solta vira âncora; esquema estranho solto fica texto", () => {
    expect(tipos(analisarMarkdown("olha https://exemplo.org"))).toEqual(["texto", "link"]);
    expect(tipos(analisarMarkdown("olha javascript://exemplo.org"))).toEqual(["texto", "texto"]);
  });

  it("mailto solto vira âncora", () => {
    expect(tipos(analisarMarkdown("escreva para mailto:ana@exemplo.org"))).toEqual(["texto", "link"]);
  });
});

describe("convite de comunidade (§3.5)", () => {
  const CODIGO = "BZD81HDNNATRJGQ5";
  const convites = (texto: string) => convitesDosNos(analisarMarkdown(texto));

  it("o link vira convite, nunca âncora, com o esquema de agora e o de até a 1.7.0", () => {
    for (const link of [`uniduni://join/${CODIGO}`, `comunidadep2p://join/${CODIGO}`]) {
      expect(analisarMarkdown(link)).toEqual([{ t: "convite", codigo: CODIGO, rotulo: link }]);
    }
  });

  it("no meio da frase, com pontuação, em negrito, com rótulo, com hífens e em minúsculas", () => {
    const link = `uniduni://join/${CODIGO}`;
    for (const texto of [
      `entra aí: ${link}, até já`,
      `"${link}"`,
      `(${link}/)`,
      `**${link}**`,
      `[entra aí](${link})`,
      "uniduni://join/bzd8-1hdn-natr-jgq5",
    ]) {
      expect(convites(texto), texto).toEqual([CODIGO]);
    }
    expect(textoSemMarcacao(`"${link}"!`)).toBe(`"${link}"!`);
  });

  it("repetido conta uma vez; código torto, outra rota e código entre crases não são convite", () => {
    expect(convites(`uniduni://join/${CODIGO} comunidadep2p://join/${CODIGO}`)).toEqual([CODIGO]);
    for (const texto of [
      "uniduni://join/CURTO",
      `uniduni://join/${CODIGO}9`,
      `uniduni://u/${CODIGO}`,
      `https://exemplo.org/join/${CODIGO}`,
      `\`uniduni://join/${CODIGO}\``,
      CODIGO,
    ]) {
      expect(convites(texto), texto).toEqual([]);
    }
  });
});

describe("escopo fechado do markdown", () => {
  it("negrito, itálico e código inline", () => {
    expect(tipos(analisarMarkdown("**a** _b_ `c`"))).toEqual(["negrito", "texto", "italico", "texto", "codigo"]);
  });

  it("código inline vence: `**x**` dentro de crase é literal", () => {
    const [no] = analisarMarkdown("`**x**`");
    expect(no).toEqual({ t: "codigo", texto: "**x**" });
  });

  it("a quebra depois do bloco é dele: solta, desenhava uma linha vazia embaixo", () => {
    expect(analisarMarkdown("```\na\n```\nficou assim")).toEqual([
      { t: "bloco", texto: "a\n" },
      { t: "texto", texto: "ficou assim" },
    ]);
    // A linha em branco que a pessoa escreveu fica.
    expect(analisarMarkdown("```\na\n```\n\nfim")[1]).toEqual({ t: "texto", texto: "\nfim" });
  });

  it("bloco de código sai inteiro, com o texto preservado", () => {
    const [no] = analisarMarkdown("```ts\nconst a = 1;\n```");
    expect(no).toEqual({ t: "bloco", texto: "const a = 1;\n" });
  });

  it("menção resolvida vira pill; texto sem menção conhecida fica texto", () => {
    expect(tipos(analisarMarkdown("oi @ana", ["@ana"]))).toEqual(["texto", "mencao"]);
    expect(tipos(analisarMarkdown("oi @ana", []))).toEqual(["texto"]);
  });

  it("HTML no conteúdo continua sendo texto — nunca vira markup", () => {
    const nos = analisarMarkdown("<img src=x onerror=alert(1)>");
    expect(tipos(nos)).toEqual(["texto"]);
  });

  it("análise de texto vazio não produz nó nenhum", () => {
    expect(analisarMarkdown("")).toEqual([]);
  });
});

describe("aninhamento e pontuação — o que a gramática antiga não reconhecia", () => {
  it("negrito com itálico dentro é negrito, não asterisco cru na tela", () => {
    const nos = analisarMarkdown("**a *b* c**");
    expect(tipos(nos)).toEqual(["negrito"]);
    const negrito = nos[0] as Extract<No, { t: "negrito" }>;
    expect(tipos([...negrito.filhos])).toEqual(["texto", "italico", "texto"]);
  });

  it("`***x***` é negrito com itálico", () => {
    const nos = analisarMarkdown("***x***");
    expect(tipos(nos)).toEqual(["negrito"]);
    const negrito = nos[0] as Extract<No, { t: "negrito" }>;
    expect(tipos([...negrito.filhos])).toEqual(["italico"]);
  });

  it("link markdown não perde o parêntese que faz parte da URL", () => {
    const [no] = analisarMarkdown("[Rust](https://pt.wikipedia.org/wiki/Rust_(linguagem))");
    expect(no).toEqual({
      t: "link",
      href: "https://pt.wikipedia.org/wiki/Rust_(linguagem)",
      rotulo: "Rust",
    });
  });

  it("o ponto que fecha a frase não entra no destino do link", () => {
    const nos = analisarMarkdown("olha https://exemplo.org/a.");
    expect(tipos(nos)).toEqual(["texto", "link", "texto"]);
    expect((nos[1] as Extract<No, { t: "link" }>).href).toBe("https://exemplo.org/a");
    expect(nos[2]).toEqual({ t: "texto", texto: "." });
  });

  it("o `)` que fecha o parêntese de quem escreveu também fica de fora", () => {
    const nos = analisarMarkdown("(veja https://exemplo.org/a)");
    const link = nos.find((n) => n.t === "link") as Extract<No, { t: "link" }>;
    expect(link.href).toBe("https://exemplo.org/a");
  });
});
