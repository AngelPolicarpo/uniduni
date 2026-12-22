/**
 * §17.5 — o pedido de `getDisplayMedia`, um só para a comunidade, a conversa direta e o Modo
 * Música.
 *
 * **O som do próprio Uniduni fica de fora** (`restrictOwnAudio`, emenda de 2026-12-22). O som
 * do sistema é tudo o que a máquina toca, as vozes da chamada inclusive: quem assistia ouvia a
 * si mesmo de volta, com atraso. Com a restrição, o Chromium troca o loopback por um que
 * exclui o processo de áudio deste app. **Só o Windows 11 sabe fazer isso**; no Windows 10 e no
 * Linux o pedido é ignorado sem erro, o som segue inteiro, e quem avisa é o seletor
 * (`excludesOwnAudio`, em `app/src/main/captura.ts`).
 *
 * **No Electron quem decide janela ou sistema é o main, não estas opções** (emenda de
 * 2026-12-22): com handler próprio, ele não lê `windowAudio` nem `systemAudio`, e por isso o
 * main nega o som de janela (`audioDaCaptura`). As duas valem no navegador:
 *
 * - `windowAudio: "window"` — o som do aplicativo capturado, e não o da máquina;
 * - `systemAudio: "exclude"` — e, explicitamente, **não** o da máquina. É esta a linha que
 *   impede a transmissão de virar "tudo o que toca aqui" quando a plataforma não sabe
 *   separar por janela: sem som a separar, a captura sobe muda, que é o desfecho honesto.
 *
 * Compartilhando a tela inteira não há janela a isolar, e a única leitura coerente de
 * "áudio" é o som do sistema — é o que se pede ali.
 *
 * As três são do padrão e ainda não estão no `lib.dom` do TypeScript desta versão; daí o `as`.
 */
export function opcoesDeCaptura(kind: "screen" | "window", audio: boolean): DisplayMediaStreamOptions {
  if (!audio) return { video: true, audio: false };
  return {
    video: true,
    audio: { restrictOwnAudio: true },
    ...(kind === "window"
      ? { windowAudio: "window", systemAudio: "exclude" }
      : { windowAudio: "exclude", systemAudio: "include" }),
  } as DisplayMediaStreamOptions;
}
