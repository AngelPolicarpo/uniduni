/**
 * Uma internet de mentira, dentro deste computador e sem precisar de senha de administrador: casas com
 * roteador, cada uma com o seu endereço público, e no meio delas uma rede que atrasa, perde e cai.
 *
 *     pessoa ─ 192.168.1.x ─ roteador (NAT) ─ 203.0.113.x ─ internet ─ nós da rede de descoberta
 *
 * Tudo vive em espaços de rede do Linux (`unshare`, `ip netns`), que somem com o ensaio. As casas usam de
 * propósito os mesmos endereços por dentro, como as de verdade.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const { default: HyperDHT } = await import(createRequire(import.meta.url).resolve('hyperdht'));

const PUBLICA = '203.0.113';
/** Com poucos, a biblioteca de rede não junta as respostas de que precisa para saber que tipo de roteador há na frente dela. */
const NOS = 48;
const PORTA_DOS_NOS = 49737;
const PORTA_STUN = 3478;

const sh = (comando, entrada) => execFileSync('sh', ['-ec', comando], { input: entrada, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

/**
 * Refaz este mesmo comando num espaço só dele, de rede, arquivos e processos: nada do que o ensaio abre
 * alcança a internet nem as caixas de som, e tudo morre junto com ele. `false` se já está dentro.
 */
export function isola() {
  if (process.env.LAB_DENTRO === '1') return false;
  if (process.platform !== 'linux') {
    console.error('este ensaio precisa de Linux: a internet de mentira usa espaços de rede do sistema.');
    process.exit(2);
  }
  const r = spawnSync(
    'unshare',
    // O `sh` fica de processo 1 para recolher os órfãos, que o Node não recolhe.
    ['--user', '--map-root-user', '--net', '--mount', '--pid', '--fork', '--kill-child', '--mount-proc', '--propagation', 'private',
      'sh', '-c', '"$@"; exit $?', 'sh', process.execPath, ...process.argv.slice(1)],
    { stdio: 'inherit', env: { ...process.env, LAB_DENTRO: '1' } },
  );
  if (r.error !== undefined) {
    console.error(`não foi possível isolar o ensaio: ${r.error.message}`);
    process.exit(2);
  }
  process.exit(r.status ?? 1);
}

/** `nat`: `comum` é o de quase toda casa; `celular` troca de porta a cada destino; `sem` é ligar direto na internet. */
const REGRAS = {
  comum: 'masquerade',
  celular: 'masquerade fully-random',
};

export class Rede {
  #nos = [];
  #stun = null;
  /** nome da casa → `{n, nat}`. */
  #casas = new Map();
  /** nome da pessoa → `{ns, casa, ip}`. */
  #pessoas = new Map();

  static async cria() {
    const r = new Rede();
    // Por `/run` se chega ao som e aos avisos da sessão de quem está usando o computador.
    sh('mount -t tmpfs none /run; mkdir -p /run/netns; if [ -d /dev/snd ]; then mount -t tmpfs none /dev/snd; fi');
    // Com endereço físico fixo: sem ele, a ponte troca de endereço quando uma casa entra, e por meio minuto ninguém a acha.
    sh('ip link set lo up; ip link add internet address 02:00:00:00:00:01 type bridge; ip link set internet up');
    for (let i = 1; i <= NOS; i++) sh(`ip addr add ${PUBLICA}.${i}/24 dev internet`);
    const bootstrap = [{ host: `${PUBLICA}.1`, port: PORTA_DOS_NOS }];
    // Mais de um, em endereços diferentes: é comparando o que cada um vê que se descobre o tipo do roteador.
    const abre = async (i) => {
      const no = new HyperDHT({ host: `${PUBLICA}.${i}`, port: PORTA_DOS_NOS, bootstrap: i === 1 ? [] : bootstrap, ephemeral: false, firewalled: false });
      await no.fullyBootstrapped();
      r.#nos.push(no);
    };
    await abre(1);
    await Promise.all(Array.from({ length: NOS - 1 }, (_, i) => abre(i + 2)));
    return r;
  }

  /** O valor de `P2P_BOOTSTRAP`. */
  get descoberta() {
    return `${PUBLICA}.1:${PORTA_DOS_NOS},${PUBLICA}.2:${PORTA_DOS_NOS}`;
  }

  casa(nome, nat = 'comum') {
    const n = this.#casas.size + 1;
    const r = `r${n}`;
    this.#casas.set(nome, { n, nat });
    if (nat === 'sem') return;
    sh(`
      ip netns add ${r}
      ip link add c${n} type veth peer name fora netns ${r}
      ip link set c${n} master internet up
      ip -n ${r} link set lo up
      ip -n ${r} addr add ${PUBLICA}.${100 + n}/24 dev fora
      ip -n ${r} link set fora up
      ip -n ${r} link add dentro address 02:00:00:00:01:01 type bridge
      ip -n ${r} addr add 192.168.1.1/24 dev dentro
      ip -n ${r} link set dentro up
      ip netns exec ${r} sh -c 'echo 1 > /proc/sys/net/ipv4/ip_forward'
    `);
    sh(`ip netns exec ${r} nft -f -`, `
      table ip casa {
        chain sai { type nat hook postrouting priority 100; oifname "fora" ${REGRAS[nat]}; }
        chain passa { type filter hook forward priority 0; policy drop; iifname "dentro" accept; ct state established,related accept; }
        # Como em todo roteador de casa: o que chega de fora sem ninguém ter chamado se perde ali. Aceito, ele
        # ocuparia a porta no roteador, e quem está dentro sairia por outra.
        chain entra { type filter hook input priority 0; policy accept; iifname "fora" ct state != { established, related } drop; }
      }
    `);
  }

  /** Um computador na casa. Devolve o que vai na frente de um comando para ele rodar lá. */
  pessoa(nome, casa) {
    const ns = `p${this.#pessoas.size + 1}`;
    sh(`ip netns add ${ns}; ip -n ${ns} link set lo up`);
    this.#pessoas.set(nome, { ns, casa: null, ip: null });
    this.muda(nome, casa);
    return ['ip', 'netns', 'exec', ns];
  }

  /** Leva o computador para outra casa: do Wi-Fi de uma para o de outra, ou para o celular. */
  muda(nome, casa) {
    const p = this.#pessoas.get(nome);
    const { n, nat } = this.#casas.get(casa);
    if (p.casa !== null) sh(`ip -n ${p.ns} link del eth0`);
    p.casa = casa;
    const k = Number(p.ns.slice(1));
    p.ip = nat === 'sem' ? `${PUBLICA}.${200 + k}` : `192.168.1.${10 + k}`;
    p.saida = nat === 'sem' ? `${PUBLICA}.1` : '192.168.1.1';
    if (nat === 'sem') sh(`ip link add ${p.ns} type veth peer name eth0 netns ${p.ns}; ip link set ${p.ns} master internet up`);
    else sh(`ip link add ${p.ns} netns r${n} type veth peer name eth0 netns ${p.ns}; ip -n r${n} link set ${p.ns} master dentro up`);
    this.#endereco(p);
  }

  #endereco({ ns, ip, saida }) {
    sh(`ip -n ${ns} addr add ${ip}/24 dev eth0; ip -n ${ns} link set eth0 up; ip -n ${ns} route add default via ${saida}`);
  }

  /** Quanto este computador já recebeu e mandou, em bytes. */
  bytes(nome) {
    const linha = sh(`ip netns exec ${this.#pessoas.get(nome).ns} cat /proc/net/dev`).split('\n').find((l) => l.includes('eth0:'));
    const n = linha.split(':')[1].trim().split(/\s+/).map(Number);
    return { entra: n[0], sai: n[8] };
  }

  /** O Wi-Fi deste computador some, com o endereço, e volta com o mesmo. */
  semWifi(nome) {
    sh(`ip -n ${this.#pessoas.get(nome).ns} link set eth0 down; ip -n ${this.#pessoas.get(nome).ns} addr flush dev eth0`);
  }

  comWifi(nome) {
    this.#endereco(this.#pessoas.get(nome));
  }

  /** A internet da casa cai: dentro dela, nada parece ter mudado. */
  cai(casa) {
    sh(`ip link set c${this.#casas.get(casa).n} down`);
  }

  volta(casa) {
    sh(`ip link set c${this.#casas.get(casa).n} up`);
  }

  /**
   * Corta a conexão do Uniduni entre este computador e uma casa, e só ela: o resto da internet dos dois continua, inclusive a
   * voz que vai direto. `portas` são as do núcleo (`Pessoa.portas()`). Devolve o que desfaz.
   */
  barra(nome, casa, portas) {
    const { ns } = this.#pessoas.get(nome);
    const la = `${PUBLICA}.${100 + this.#casas.get(casa).n}`;
    const quais = `{ ${portas.join(', ')} }`;
    sh(`ip netns exec ${ns} nft -f -`, `
      table ip barra {
        chain sai { type filter hook output priority 0; ip daddr ${la} udp sport ${quais} drop; }
        chain entra { type filter hook input priority 0; ip saddr ${la} udp dport ${quais} drop; }
      }
    `);
    return () => sh(`ip netns exec ${ns} nft delete table ip barra`);
  }

  /** `atraso` e `varia` em ms, por sentido; `perda` em %, `mbps` de teto. Sem nada, volta a ser boa. */
  qualidade(casa, { atraso = 0, varia = 0, perda = 0, mbps } = {}) {
    const { n } = this.#casas.get(casa);
    const regra = [
      'netem limit 2000',
      atraso > 0 ? `delay ${atraso}ms ${varia}ms` : '',
      perda > 0 ? `loss ${perda}%` : '',
      mbps === undefined ? '' : `rate ${mbps}mbit`,
    ].join(' ');
    sh(`tc qdisc replace dev c${n} root ${regra}; tc -n r${n} qdisc replace dev fora root ${regra}`);
  }

  /** Um servidor público que diz a cada um o seu endereço. Devolve o valor de `P2P_STUN_SERVERS`. */
  async stunDeFora() {
    if (this.#stun === null) {
      const s = dgram.createSocket('udp4');
      s.pedidos = 0;
      s.on('message', (m, de) => {
        if (m.length < 20 || m.readUInt16BE(0) !== 0x0001) return;
        s.pedidos += 1;
        const r = Buffer.alloc(32);
        r.writeUInt16BE(0x0101, 0);
        r.writeUInt16BE(12, 2);
        m.copy(r, 4, 4, 20);
        r.writeUInt16BE(0x0020, 20);
        r.writeUInt16BE(8, 22);
        r[25] = 1;
        r.writeUInt16BE(de.port ^ 0x2112, 26);
        de.address.split('.').forEach((x, i) => { r[28 + i] = Number(x) ^ m[4 + i]; });
        s.send(r, de.port, de.address);
      });
      await new Promise((ok) => s.bind(PORTA_STUN, `${PUBLICA}.${NOS}`, ok));
      this.#stun = s;
    }
    return `stun:${PUBLICA}.${NOS}:${PORTA_STUN}`;
  }

  get pedidosAoStun() {
    return this.#stun?.pedidos ?? 0;
  }

  async fecha() {
    this.#stun?.close();
    await Promise.all(this.#nos.map((n) => n.destroy({ force: true })));
  }
}
