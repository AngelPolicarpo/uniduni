import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { MessagePortMain } from 'electron';

const programa = path.join(__dirname, 'audio-pipewire').replace(/\.asar\/dist\//, '.asar.unpacked/dist/');

export function temPipeWire(): boolean {
  if (process.platform !== 'linux' || !existsSync(programa)) return false;
  const pasta = process.env.PIPEWIRE_RUNTIME_DIR || process.env.XDG_RUNTIME_DIR || '/run/user/' + process.getuid?.();
  const servidor = process.env.PIPEWIRE_REMOTE || 'pipewire-0';
  return existsSync(path.resolve(pasta, servidor));
}

/** A autorização é de uma única captura. Tela e música podem estar ativas ao mesmo tempo. */
export class AudioLinux {
  #ate = 0;
  #ativos = new Set<() => void>();

  autorizar(permitido: boolean): void {
    this.#ate = permitido ? Date.now() + 10_000 : 0;
  }

  encerrar(): void {
    this.autorizar(false);
    for (const fechar of this.#ativos) fechar();
  }

  abrir(porta: MessagePortMain): void {
    const permitido = Date.now() < this.#ate;
    this.autorizar(false);
    if (!permitido || !temPipeWire()) {
      porta.postMessage(null);
      porta.close();
      return;
    }

    const processo = spawn(programa, [], { stdio: ['ignore', 'pipe', 'ignore'] });
    let pronto = false;
    let resto = Buffer.alloc(0);
    let pendentes = 0;
    const fechar = () => {
      if (!this.#ativos.delete(fechar)) return;
      if (processo.exitCode === null && !processo.killed) processo.kill();
      porta.postMessage(null);
      porta.close();
    };
    this.#ativos.add(fechar);
    processo.once('error', fechar);
    processo.once('close', fechar);
    porta.once('close', fechar);
    porta.on('message', ({ data }) => {
      if (data === 'parar') fechar();
      if (data === 'recebido' && pendentes > 0) pendentes--;
    });
    porta.start();

    // PCM estéreo, 48 kHz, 16 bits. Leituras do pipe podem dividir até uma amostra.
    // Limitar também a fila IPC evita tocar áudio antigo ao retomar a janela.
    const pacote = 480 * 2 * 2;
    processo.stdout.on('data', (bytes: Buffer) => {
      if (!this.#ativos.has(fechar)) return;
      let dados = resto.length ? Buffer.concat([resto, bytes]) : bytes;
      if (!pronto && dados.length >= 4) {
        if (dados.toString('ascii', 0, 4) !== 'PW48') return fechar();
        dados = dados.subarray(4);
        pronto = true;
        porta.postMessage('pronto');
      }
      while (dados.length >= pacote) {
        if (pendentes < 10) {
          porta.postMessage(new Uint8Array(dados.subarray(0, pacote)));
          pendentes++;
        }
        dados = dados.subarray(pacote);
      }
      resto = Buffer.from(dados);
    });
  }
}
