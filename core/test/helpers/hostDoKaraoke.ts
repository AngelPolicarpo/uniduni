// B48 — o processo do host de `voz-host-reinicia.test.ts`. Sobe, avisa o pai e fica de pé
// até levar `kill -9`. Não é teste (o glob de `npm test` só pega `*.test.js`).

import { mundoDoKaraoke, subirNoDoKaraoke, type Bootstrap } from './karaoke.ts';

const bootstrap = JSON.parse(process.env['KARAOKE_BOOTSTRAP'] ?? '[]') as Bootstrap;
const dir = process.env['KARAOKE_DIR'];
const primeiraVez = process.env['KARAOKE_PRIMEIRA'] === '1';
const mundo = mundoDoKaraoke();

await subirNoDoKaraoke({
  rotulo: 'host-karaoke',
  bootstrap,
  identity: mundo.fundador,
  hosted: true,
  ...(dir !== undefined ? { dir } : {}),
  ...(primeiraVez ? { genesisBlocks: mundo.blocks } : {}),
});
process.send?.({ pronto: true });
// De pé até o pai matar: o `setInterval` segura o laço de eventos.
setInterval(() => {}, 1 << 30);
