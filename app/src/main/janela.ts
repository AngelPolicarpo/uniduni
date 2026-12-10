import { screen } from 'electron';

/** Tamanho preferido da janela na primeira abertura: cabe o layout Desktop inteiro (§16). */
const PREFERIDO = { width: 1440, height: 900 } as const;
export const MINIMO = { width: 800, height: 600 } as const;

/**
 * O tamanho inicial vem da área útil da tela, até 1440×900.
 *
 * Era 1200×800 fixo, e o Desktop da spec começa em 1280px (`tokens.css`,
 * `--breakpoint-desktop`): todo mundo abria no layout de Tablet, com membros e thread como
 * sobreposição com scrim sobre o canal. Numa tela com 1280px ou mais de área útil a janela
 * já nasce Desktop; numa menor, ocupa o que há, e os breakpoints seguem os da spec.
 */
export function tamanhoInicial(areaUtil: { width: number; height: number }): {
  width: number;
  height: number;
} {
  return {
    width: Math.max(MINIMO.width, Math.min(PREFERIDO.width, areaUtil.width)),
    height: Math.max(MINIMO.height, Math.min(PREFERIDO.height, areaUtil.height)),
  };
}

/** Na tela principal, que é onde a janela sem posição abre. */
export function tamanhoInicialNaTela(): { width: number; height: number } {
  return tamanhoInicial(screen.getPrimaryDisplay().workAreaSize);
}
