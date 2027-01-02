// Só o pacote Linux usa o capturador nativo. A biblioteca vem do sistema.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

if (process.platform === 'linux') {
  const flags = execFileSync('pkg-config', ['--cflags', '--libs', 'libpipewire-0.3'], { encoding: 'utf8' });
  mkdirSync('dist/main', { recursive: true });
  execFileSync(process.env.CXX || 'c++', [
    '-std=gnu++20', '-O2', '-Wall', 'native/audio-pipewire.cpp',
    ...flags.trim().split(/\s+/), '-o', 'dist/main/audio-pipewire',
  ], { stdio: 'inherit' });
}
