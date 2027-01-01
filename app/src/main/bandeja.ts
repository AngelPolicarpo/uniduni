import { app, dialog, Menu, nativeImage, Tray, type BrowserWindow } from 'electron';
import { executarComPrazo, type Executar } from './captura';

// No Linux, criar um Tray pode dar certo mesmo sem nenhum painel para exibi-lo.
// Antes de esconder a janela, conferir se existe quem mostre o ícone.
export async function painelDisponivel(executar: Executar = executarComPrazo): Promise<boolean> {
  const servico = 'org.kde.StatusNotifierWatcher';
  const caminho = '/StatusNotifierWatcher';
  const propriedade = 'IsStatusNotifierHostRegistered';
  const tentativas: [string, string[]][] = [
    ['busctl', ['--user', 'get-property', servico, caminho, servico, propriedade]],
    ['gdbus', ['call', '--session', '--dest', servico, '--object-path', caminho,
      '--method', 'org.freedesktop.DBus.Properties.Get', servico, propriedade]],
  ];
  for (const [cmd, args] of tentativas) {
    try {
      const valor = /\b(true|false)\b/.exec(await executar(cmd, args));
      if (valor) return valor[1] === 'true';
    } catch { /* Tentar a outra ferramenta. */ }
  }
  return false;
}

/** Uma janela de verdade durante toda a chamada, inclusive enquanto estiver escondida. */
export class Bandeja {
  #icone?: Tray;
  #pedido?: symbol;
  #fimDeSessao = false;
  aoFechar = false;

  constructor(private janela: BrowserWindow, private imagem: string, private encerrando: () => boolean) {
    janela.on('query-session-end', () => { this.#fimDeSessao = true; });
    janela.on('close', evento => {
      if (!this.aoFechar || this.#saindo()) return;
      evento.preventDefault();
      void this.ocultar();
    });
    janela.on('closed', () => this.destruir());

    // Com backgroundThrottling desligado o documento pode continuar "visível" na bandeja.
    const avisar = () => {
      if (!janela.isDestroyed() && !janela.webContents.isDestroyed()) {
        janela.webContents.send('window-visible', janela.isVisible() && !janela.isMinimized());
      }
    };
    janela.webContents.on('did-finish-load', avisar);
    janela.on('hide', avisar);
    janela.on('show', avisar);
    janela.on('minimize', avisar);
    janela.on('restore', avisar);
  }

  #saindo(): boolean {
    return this.encerrando() || this.#fimDeSessao || this.janela.isDestroyed();
  }

  abrir(): void {
    this.#pedido = undefined;
    if (this.#saindo()) return;
    if (this.janela.isMinimized()) this.janela.restore();
    if (!this.janela.isVisible()) this.janela.show();
    this.janela.focus();
  }

  async ocultar(): Promise<void> {
    if (this.#saindo() || this.#pedido) return;
    // Sem display, o GTK pode encerrar o processo ao criar o ícone ou o diálogo.
    if (process.platform === 'linux' && app.commandLine.getSwitchValue('ozone-platform') === 'headless') {
      this.janela.minimize();
      return;
    }
    const pedido = this.#pedido = Symbol();
    try {
      const disponivel = process.platform !== 'linux' || await painelDisponivel();
      if (pedido !== this.#pedido || this.#saindo()) return;
      if (!disponivel) throw new Error('Painel de ícones indisponível');
      if (!this.#icone || this.#icone.isDestroyed()) {
        const imagem = nativeImage.createFromPath(this.imagem);
        if (imagem.isEmpty()) throw new Error('Ícone do Uniduni indisponível');
        const icone = this.#icone = new Tray(imagem.resize({ width: 32, height: 32 }));
        icone.setToolTip('Uniduni');
        icone.on('click', () => this.abrir());
        icone.setContextMenu(Menu.buildFromTemplate([
          { label: 'Abrir Uniduni', click: () => this.abrir() },
          { type: 'separator' },
          { label: 'Sair do Uniduni', click: () => app.quit() },
        ]));
      }
      this.janela.hide();
    } catch (erro) {
      console.warn('[bandeja]', erro);
      this.#destruirIcone();
      if (this.#saindo()) return;
      const { response } = await dialog.showMessageBox(this.janela, {
        type: 'info',
        message: 'A bandeja do sistema está indisponível.',
        detail: 'Você pode minimizar a janela para continuar com o Uniduni aberto.',
        buttons: ['Minimizar', 'Sair do Uniduni', 'Cancelar'],
        defaultId: 0, cancelId: 2,
      }).catch(() => ({ response: 0 }));
      if (pedido !== this.#pedido || this.#saindo()) return;
      if (response === 0) this.janela.minimize();
      if (response === 1) app.quit();
    } finally {
      if (pedido === this.#pedido) this.#pedido = undefined;
    }
  }

  #destruirIcone(): void {
    if (this.#icone && !this.#icone.isDestroyed()) this.#icone.destroy();
    this.#icone = undefined;
  }

  destruir(): void {
    this.#pedido = undefined;
    this.#destruirIcone();
  }
}
