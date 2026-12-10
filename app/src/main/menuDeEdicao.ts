import { Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron';

/**
 * Menu de edição do sistema no clique direito (`frontend.md` §6, emenda de 2026-12-10, item 5).
 *
 * Sem este handler o Electron não mostra menu nenhum: clique direito no compositor não
 * oferecia Colar, e um texto selecionado fora das mensagens não tinha Copiar. Os menus do
 * produto (mensagem, canal, membro, rail) fazem `preventDefault` no `contextmenu`, e aí o
 * evento `context-menu` não chega aqui — os dois nunca abrem juntos.
 */
export function itensDoMenuDeEdicao(
  params: Pick<ContextMenuParams, 'isEditable' | 'selectionText' | 'editFlags'>,
): MenuItemConstructorOptions[] {
  if (params.isEditable) {
    return [
      { role: 'cut', label: 'Recortar', enabled: params.editFlags.canCut },
      { role: 'copy', label: 'Copiar', enabled: params.editFlags.canCopy },
      { role: 'paste', label: 'Colar', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', label: 'Selecionar tudo', enabled: params.editFlags.canSelectAll },
    ];
  }
  if (params.selectionText.trim() !== '') {
    return [{ role: 'copy', label: 'Copiar', enabled: params.editFlags.canCopy }];
  }
  return [];
}

export function ligarMenuDeEdicao(janela: BrowserWindow): void {
  janela.webContents.on('context-menu', (_evento, params) => {
    const itens = itensDoMenuDeEdicao(params);
    if (itens.length === 0) return;
    Menu.buildFromTemplate(itens).popup({ window: janela });
  });
}
