import { describe, expect, it } from "vitest";

import { formatMessageTimestamp, partirNomeDeArquivo } from "../format";

describe("carimbo da mensagem (§5.10)", () => {
  const agora = new Date(2026, 11, 22, 15, 0);
  it("diz o dia pelo nome, depois pela data, e o ano só quando é outro", () => {
    expect(formatMessageTimestamp(new Date(2026, 11, 22, 9, 14), agora)).toBe("hoje 09:14");
    expect(formatMessageTimestamp(new Date(2026, 11, 21, 9, 14), agora)).toBe("ontem 09:14");
    expect(formatMessageTimestamp(new Date(2026, 2, 12, 9, 14), agora)).toBe("12 mar 09:14");
    expect(formatMessageTimestamp(new Date(2025, 2, 12, 9, 14), agora)).toBe("12 mar 2025 09:14");
  });
});

describe("partirNomeDeArquivo (§18: trunca no meio, com a extensão à vista)", () => {
  it("nome curto não se parte", () => {
    expect(partirNomeDeArquivo("foto.png")).toEqual(["foto.png", ""]);
    expect(partirNomeDeArquivo("LEIAME")).toEqual(["LEIAME", ""]);
  });

  it("nome longo guarda o fim com a extensão, e as duas partes juntas são o nome", () => {
    const nome = "aula-webrtc-completa-do-primeiro-semestre.mp4";
    const [inicio, fim] = partirNomeDeArquivo(nome);
    expect(fim).toBe("mestre.mp4");
    expect(inicio + fim).toBe(nome);
  });

  it("sem extensão, ou com um “ponto” longe do fim, o final ainda aparece", () => {
    expect(partirNomeDeArquivo("a".repeat(40))[1]).toBe("aaaaaa");
    expect(partirNomeDeArquivo(`v1.${"b".repeat(40)}`)[1]).toBe("bbbbbb");
  });

  it("não parte um emoji ao meio", () => {
    const [inicio, fim] = partirNomeDeArquivo("🎧".repeat(20) + ".ogg");
    expect(inicio).toBe("🎧".repeat(14));
    expect(fim).toBe("🎧".repeat(6) + ".ogg");
  });

  it("marca de direção não disfarça a extensão", () => {
    // Com a marca, o sistema desenha "fotoexe.jpg" para um arquivo que é "fotogpj.exe".
    expect(partirNomeDeArquivo("foto\u202Egpj.exe").join("")).toBe("fotogpj.exe");
  });
});
