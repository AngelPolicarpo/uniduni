/**
 * No núcleo, quando o ensaio pede (`LAB_RASTRO=1`): anota em `rastro.jsonl` cada tentativa de ligação, como acabou e o que se
 * sabia do roteador dos dois lados. É só para entender uma demora.
 */
const fs = require('node:fs');
const path = require('node:path');
const daqui = (m) => require(path.join(__dirname, '../../../core/node_modules', m));
const DHT = daqui('hyperdht');
const Puncher = daqui('hyperdht/lib/holepuncher.js');

const arquivo = path.join(process.env.LAB_CAIXAS, '../rastro.jsonl');
const anota = (x) => fs.appendFileSync(arquivo, `${JSON.stringify({ t: Date.now(), ...x })}\n`);
const curto = (k) => Buffer.from(k).toString('hex').slice(0, 8);

const liga = DHT.prototype.connect;
DHT.prototype.connect = function (chave, o) {
  const s = liga.call(this, chave, o);
  const de = Date.now();
  const quem = curto(chave);
  anota({ ev: 'tenta', quem, relays: o?.relayAddresses?.length ?? 0 });
  s.on('error', (e) => anota({ ev: 'erro', quem, code: e.code, texto: e.message, em: Date.now() - de }));
  s.on('open', () => anota({ ev: 'abriu', quem, em: Date.now() - de }));
  return s;
};
const acaba = Puncher.prototype.destroy;
Puncher.prototype.destroy = function () {
  if (!this.destroyed) {
    anota({
      ev: this.connected ? 'furou' : 'não furou', eu: this.nat.firewall, ele: this.remoteFirewall, iniciei: this.isInitiator,
      batendo: this.punching, dificeis: `${this.dht._randomPunches}/${this.dht._randomPunchLimit}`, intervalo: this.dht._randomPunchInterval, amostras: this.nat.sampled,
    });
  }
  return acaba.call(this);
};
const emite = DHT.prototype.emit;
DHT.prototype.emit = function (ev, ...a) {
  if (ev === 'network-change' || ev === 'wakeup') anota({ ev });
  return emite.call(this, ev, ...a);
};
