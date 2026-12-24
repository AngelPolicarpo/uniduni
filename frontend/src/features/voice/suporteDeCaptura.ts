/**
 * §17.5 — o que a plataforma faz com captura, como o seletor de fonte o lê.
 *
 * Mora fora de `ShareSourceModal.tsx` para ser testável sem render (B20): é aqui que mora a
 * regra que decide se "Uma janela" fica ao alcance onde a escolha da fonte é do sistema.
 */

export type TipoDeCaptura = "screen" | "window";

export interface SuporteDeCaptura {
  screen: boolean;
  window: boolean;
  platform: string;
  /** O sistema é quem escolhe a fonte (Wayland/`xdg-desktop-portal`) — ver o main. */
  systemPicker: boolean;
  /**
   * Os tipos que a caixa do sistema oferece (emenda de 2026-12-07, B32). `null` ou ausente =
   * não se sabe, e nada é escondido. Opcional porque a ponte pode ser de um shell anterior.
   */
  systemSourceTypes?: TipoDeCaptura[] | null;
  /**
   * O som do sistema vai sem o do próprio Uniduni (emenda de 2026-12-22). Ausente = não se
   * sabe, e aí se diz que vai junto: avisar a mais custa menos do que a pessoa descobrir pelos
   * outros.
   */
  excludesOwnAudio?: boolean;
}

/** O que o som do sistema leva, dito antes de alguém o ligar. */
export function dicaDoSomDoSistema(suporte: SuporteDeCaptura | null): string {
  return suporte?.excludesOwnAudio === true
    ? "Tudo o que estiver tocando neste computador, menos as vozes da chamada."
    : "Tudo o que estiver tocando neste computador, inclusive as vozes da chamada: quem assiste pode ouvir a si mesmo.";
}

/**
 * O tipo está ao alcance? Onde a escolha é do sistema, só se a caixa dele o oferece: o main
 * pede ao portal **só** o tipo escolhido aqui (emenda de 2026-12-07, B32), e pedir janela a
 * um portal que só tem telas volta ao renderer como `AbortError` — o mesmo erro da
 * desistência na caixa —, então o botão não faria nada e não diria por quê. Onde não se
 * sabe, tudo fica: esconder o que talvez exista é pior do que a recusa.
 */
export function tipoOferecido(suporte: SuporteDeCaptura | null, tipo: TipoDeCaptura): boolean {
  if (suporte === null || !suporte.systemPicker) return true;
  const tipos = suporte.systemSourceTypes;
  return tipos === undefined || tipos === null || tipos.includes(tipo);
}
