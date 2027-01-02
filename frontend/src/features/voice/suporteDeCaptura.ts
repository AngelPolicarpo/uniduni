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
  /** Só oferecer áudio quando a plataforma confirmar a exclusão do Uniduni. */
  excludesOwnAudio?: boolean;
}

export function dicaDoSomDoSistema(suporte: SuporteDeCaptura | null): string {
  if (!suporte?.screen || !suporte.excludesOwnAudio) {
    return "Este sistema não consegue separar o áudio da chamada. Você pode compartilhar a imagem.";
  }
  return suporte.platform === "linux"
    ? "Som dos outros aplicativos na saída padrão. O áudio do Uniduni fica de fora."
    : "Som dos outros aplicativos, sem o áudio do Uniduni.";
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
