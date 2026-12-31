/**
 * §17.5 — o pedido de `getDisplayMedia`, um só para a sala, a conversa direta e o Modo Música.
 *
 * O som do próprio Uniduni fica de fora (`restrictOwnAudio`): o do sistema é tudo o que o computador toca, e
 * quem assiste ouviria a própria voz de volta, com atraso. Só o Windows 11 sabe fazer isso; no Windows 10 e
 * no Linux o pedido é ignorado sem erro, e quem avisa é o seletor (`excludesOwnAudio`, em
 * `app/src/main/captura.ts`).
 *
 * No Electron quem separa janela de sistema é o main (`audioDaCaptura`), que não lê `windowAudio` nem
 * `systemAudio`. As duas valem no navegador: ao mostrar uma janela, o som é o do aplicativo dela, e nunca o
 * do computador inteiro.
 *
 * Sem estas opções o Electron 43 no Linux tratou o som como voz mono e suprimiu até um tom
 * constante. São preferências, para aceitar fontes que só entregam um canal ou outra taxa.
 */
export function opcoesDeCaptura(kind: "screen" | "window", audio: boolean): DisplayMediaStreamOptions {
  if (!audio) return { video: true, audio: false };
  return {
    video: true,
    audio: {
      restrictOwnAudio: true,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
      sampleRate: 48_000,
    },
    ...(kind === "window"
      ? { windowAudio: "window", systemAudio: "exclude" }
      : { windowAudio: "exclude", systemAudio: "include" }),
  } as DisplayMediaStreamOptions;
}
