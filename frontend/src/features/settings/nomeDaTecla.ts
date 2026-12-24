/** `KeyboardEvent.key` → como a tecla se chama. O espaço, cru, aparecia em branco na tela. */
const NOMES: Record<string, string> = {
  " ": "Espaço",
  Control: "Ctrl",
  AltGraph: "Alt Gr",
  Meta: "Windows",
  ContextMenu: "Menu",
  PrintScreen: "Print Screen",
  CapsLock: "Caps Lock",
  ScrollLock: "Scroll Lock",
  NumLock: "Num Lock",
  PageUp: "Page Up",
  PageDown: "Page Down",
  ArrowUp: "Seta para cima",
  ArrowDown: "Seta para baixo",
  ArrowLeft: "Seta para a esquerda",
  ArrowRight: "Seta para a direita",
};

export function nomeDaTecla(tecla: string): string {
  return NOMES[tecla] ?? (tecla.length === 1 ? tecla.toLocaleUpperCase("pt-BR") : tecla);
}

/** Acento morto e tecla que o sistema não identifica não distinguem uma tecla da outra. */
export function serveDeAtalho(tecla: string): boolean {
  return tecla !== "Dead" && tecla !== "Unidentified" && tecla !== "Process";
}

/**
 * As teclas de que um campo de texto precisa: as que escrevem, apagam e andam com o cursor, e as
 * que mudam a letra seguinte (com Shift, o microfone abriria a cada maiúscula).
 */
const DO_TEXTO = /^(.|Enter|Backspace|Delete|Home|End|PageUp|PageDown|Arrow\w+|Shift|AltGraph)$/u;

/** Com o cursor num campo, a tecla é do texto, e não abre o microfone. */
export function escreveNoCampo(tecla: string): boolean {
  return DO_TEXTO.test(tecla);
}
