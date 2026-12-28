/**
 * Entra na página antes do app (`gancho.cjs`). Não muda o que ele faz: guarda as
 * ligações que ele abre, para o ensaio medir, e troca a tela a transmitir, que este ambiente não tem.
 */
(() => {
  const Original = globalThis.RTCPeerConnection;
  const lab = {
    /** As ligações, na ordem em que nasceram. */
    pcs: [],
    /** O que toca a voz de cada um. */
    sons: [],
    /** Só pelo caminho com ajuda, como quando nada liga direto. */
    soRelay: false,
    /** O que o app pediu ao capturar a tela. */
    capturas: [],
    /** A próxima captura termina com este erro. */
    recusaCaptura: null,
  };
  globalThis.__lab = lab;

  const comPolitica = (c) => (lab.soRelay ? { ...c, iceTransportPolicy: 'relay' } : c);
  globalThis.RTCPeerConnection = class RTCPeerConnection extends Original {
    constructor(c, ...resto) {
      super(comPolitica(c), ...resto);
      lab.pcs.push(this);
    }
    setConfiguration(c) {
      super.setConfiguration(comPolitica(c));
    }
  };

  const Som = globalThis.Audio;
  globalThis.Audio = function Audio(...a) {
    const el = new Som(...a);
    lab.sons.push(el);
    return el;
  };

  /** Uma tela que se mexe, e o som do sistema se ele foi pedido. */
  MediaDevices.prototype.getDisplayMedia = async function getDisplayMedia(pedido) {
    lab.capturas.push(JSON.parse(JSON.stringify(pedido ?? {})));
    if (lab.recusaCaptura !== null) {
      const nome = lab.recusaCaptura;
      lab.recusaCaptura = null;
      throw new DOMException('recusada no ensaio', nome);
    }
    const tela = document.createElement('canvas');
    tela.width = 1280;
    tela.height = 720;
    const g = tela.getContext('2d');
    let n = 0;
    const pinta = () => {
      n += 1;
      g.fillStyle = `hsl(${n % 360} 70% 40%)`;
      g.fillRect(0, 0, tela.width, tela.height);
      g.fillStyle = '#fff';
      g.font = '96px sans-serif';
      g.fillText(String(n), 80 + ((n * 7) % 900), 380);
    };
    pinta();
    const relogio = setInterval(pinta, 33);
    const s = tela.captureStream(30);
    if (pedido?.audio) {
      const ctx = new AudioContext();
      const tom = ctx.createOscillator();
      const saida = ctx.createMediaStreamDestination();
      tom.frequency.value = 660;
      tom.connect(saida);
      tom.start();
      s.addTrack(saida.stream.getAudioTracks()[0]);
    }
    const [video] = s.getVideoTracks();
    // O nome que o sistema dá quando não tem nenhum melhor.
    Object.defineProperty(video, 'label', { value: 'screen:1:0' });
    const para = video.stop.bind(video);
    video.stop = () => {
      clearInterval(relogio);
      para();
    };
    /** O botão "Parar" do sistema: a trilha acaba sem ninguém pedir. */
    lab.acabaCaptura = () => {
      video.stop();
      video.dispatchEvent(new Event('ended'));
    };
    return s;
  };

  /** O que passa por cada ligação aberta. */
  lab.medidas = async () => {
    const r = [];
    for (const pc of lab.pcs) {
      if (pc.connectionState === 'closed') continue;
      const m = { estado: pc.connectionState, gelo: pc.iceConnectionState, entra: {}, sai: {}, caminho: null };
      const todos = new Map();
      (await pc.getStats()).forEach((s) => todos.set(s.id, s));
      for (const s of todos.values()) {
        if (s.type === 'inbound-rtp') {
          m.entra[s.mid] = {
            tipo: s.kind, bytes: s.bytesReceived, pacotes: s.packetsReceived, perdidos: s.packetsLost,
            energia: s.totalAudioEnergy, quadros: s.framesDecoded, altura: s.frameHeight, atraso: s.jitter,
            espera: s.jitterBufferDelay, emitidas: s.jitterBufferEmittedCount, inventadas: s.concealedSamples, amostras: s.totalSamplesReceived,
          };
        } else if (s.type === 'outbound-rtp') {
          m.sai[s.mid] = { tipo: s.kind, bytes: s.bytesSent, altura: s.frameHeight, quadros: s.framesEncoded, teto: s.targetBitrate };
        } else if (s.type === 'transport' && s.selectedCandidatePairId !== undefined) {
          const par = todos.get(s.selectedCandidatePairId);
          const local = todos.get(par?.localCandidateId);
          const dela = todos.get(par?.remoteCandidateId);
          m.caminho = {
            daqui: local?.candidateType, dela: dela?.candidateType, protocolo: local?.protocol,
            enderecoDela: `${dela?.address ?? ''}:${dela?.port ?? ''}`, pelo: local?.url ?? null, ida: par?.currentRoundTripTime,
          };
        }
      }
      r.push(m);
    }
    return r;
  };
})();
