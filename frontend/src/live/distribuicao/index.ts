import { useSettingsStore } from "../../store/settingsStore";
import { agendarTimeoutDeInicio, cancelarTimeoutDeInicio, useVoiceStore, type ActiveShare } from "../../store/voiceStore";
import { esquecerTelaRecebida, guardarTelaRecebida } from "../telaStreams";
import type { MalhaDeVoz } from "../voz";
import { Banda, Credito, perfilDeVideo, repartir, type Medicao } from "./banda";
import type { Mensagem } from "./canal";
import { temCodec } from "./codec";
import { Envio } from "./envio";
import { conviteValido, Recepcao } from "./recepcao";
import { destaque } from "./visibilidade";
import { rotaDe } from "./quadros";

const voz = useVoiceStore.getState;
const preferencias = () => useSettingsStore.getState().redeDeVideo;
const tela = (id: string) => voz().shares.find(t => t.sessionId === id);
const vendo = (t: ActiveShare) => !t.oculto && t.phase !== "failed";
const visivel = (t: ActiveShare) => vendo(t) && (t.phase === "starting" || destaque(t.sessionId) > 0);
// Pedir a imagem durante a abertura já é necessário, mas a ajuda espera o vídeo aparecer.
const assistindo = (t: ActiveShare) => t.phase === "live" && visivel(t);

function informar(id: string, patch: Partial<ActiveShare>): void {
  useVoiceStore.setState(s => ({ shares: s.shares.map(t => t.sessionId === id ? { ...t, ...patch } : t) }));
}

/** Um coordenador efêmero por chamada, local ao dispositivo. Cada apresentador
 * decide as rotas da própria tela. Participantes antigos continuam em RTP. */
export class Distribuicao {
  readonly #malha: MalhaDeVoz;
  #banda = new Banda();
  #credito = new Credito();
  #enviando?: { id: string; envio: Envio };
  #recebendo = new Map<string, Recepcao>();
  #indisponivel = new Set<string>();
  #avisadas = new Set<string>();
  #pausas = new Map<string, number>();
  #audiencia = 0;
  #pausou = false;
  #som = 0;
  #camera = new Map<string, { em: number; tamanho: number }>();
  #medicoes = new Map<string, Medicao>();
  #proxima = 0;
  #geracao = 0;
  #medindo = false;

  constructor(malha: MalhaDeVoz) { this.#malha = malha; }

  #cotas() {
    return this.#banda.dividir(preferencias(), this.#malha.ouvintes, this.#malha.alturaDaCamera !== null,
      this.#audiencia > 0, this.#som, voz().musicaAtiva);
  }

  distribuir(id: string, imagem: MediaStreamTrack, pedidos: Map<string, number>, comSom: boolean) {
    if (id !== this.#enviando?.id) {
      this.parar();
      this.#enviando = { id, envio: new Envio(id, this.#malha) };
      this.#verificar();
    }
    this.#audiencia = pedidos.size;
    this.#som = comSom ? pedidos.size : 0;
    const limite = this.#cotas().tela;
    const { cotas, colaboradores, atendidos } = this.#enviando!.envio.calcular(imagem, pedidos, limite, performance.now());
    // Uma pausa renovável evita anunciar falha ou congelar sem explicação. Se o
    // remetente desaparecer durante a pausa, o aviso também expira.
    if (!limite || this.#pausou) {
      this.#pausou = !limite;
      const aviso = JSON.stringify({ t: this.#pausou ? "pausa" : "retoma", s: id });
      for (const k of pedidos.keys()) this.#malha.enviarDados(k, aviso);
    }
    const distribuicao = { colaboradores, atendidos, kbps: this.#banda.kbps, teto: limite };
    if (tela(id) && JSON.stringify(tela(id)?.distribuicao) !== JSON.stringify(distribuicao)) informar(id, { distribuicao });
    return cotas;
  }

  parar(): void {
    this.#enviando?.envio.fechar();
    this.#enviando = undefined;
    this.#audiencia = this.#som = 0;
    this.#pausou = false;
  }

  #oferta(t: ActiveShare): number {
    const opt = preferencias().colaborar;
    if (this.#enviando || opt === "nunca" || (opt === "assistindo" && !assistindo(t))) return 0;
    // Uma cota para o computador inteiro. Não prometer a mesma banda a duas telas.
    for (const [id, r] of this.#recebendo) if (r.raiz && id !== t.sessionId) return 0;
    const m = this.#medicoes.get(t.presenterId);
    if (!m || m.rtt > 300 || m.perda > 0.03 || m.fila > 32_768) return 0;
    return this.#cotas().repasse;
  }

  #permitida(t: ActiveShare, raiz: boolean, assiste: boolean): boolean {
    if (!temCodec() || this.#indisponivel.has(t.sessionId) || assiste !== vendo(t)) return false;
    if (assiste && !visivel(t)) return false;
    return !raiz || this.#oferta(t) >= 600;
  }

  receber(de: string, dado: Mensagem): void {
    if (typeof dado !== "string") {
      const rota = rotaDe(dado);
      for (const r of this.#recebendo.values()) if (r.rota === rota) r.recebe(de, dado);
      return;
    }
    let x: Record<string, unknown>;
    try { x = JSON.parse(dado); } catch { return; }
    if (!x || typeof x !== "object") return;
    const agora = performance.now();
    if (x.t === "camera") {
      if (x.v === 0 || x.v === 1 || x.v === 2) this.#camera.set(de, { em: agora, tamanho: x.v });
      return;
    }
    if (typeof x.s !== "string") return;
    const id = x.s;
    if (x.t === "oferta") {
      if (this.#enviando?.id !== id || typeof x.k !== "number" || !Number.isFinite(x.k)) return;
      this.#enviando.envio.registrar({
        id: de, em: agora, aceita: x.aceita === true, visivel: x.visivel === true, vendo: x.vendo === true,
        kbps: Math.max(0, Math.min(100_000, Math.floor(x.k))),
        n: typeof x.n === "number" && Number.isSafeInteger(x.n) ? x.n : 0,
        rota: typeof x.rota === "string" ? x.rota : "",
      });
      return;
    }
    const t = tela(id), r = this.#recebendo.get(id);
    if (!t) return;
    if (x.t === "retoma" && t.presenterId.toLowerCase() === de && t.semBanda) {
      this.#retomar(t);
      return;
    }
    if (x.t === "pausa" && t.presenterId.toLowerCase() === de && vendo(t)) {
      this.#pausas.set(id, agora + 3000);
      cancelarTimeoutDeInicio(id);
      if (!t.semBanda) {
        this.#soltar(id);
        this.#malha.rearmarVideo(de, "tela");
        // Um <video> com a trilha de imagem parada pode ficar esperando por
        // outro quadro e interromper também o som. Deixar só a trilha de áudio.
        const som = this.#malha.telaRecebida(de)?.getAudioTracks()[0];
        if (som) {
          guardarTelaRecebida(de, new MediaStream([som]));
          voz().telaChegou(id);
          voz().telaDoParChegou();
        }
        informar(id, { semBanda: true });
      }
      return;
    }
    if (typeof x.rota !== "string") return;
    if (x.t === "aceito") {
      if (r?.rota === x.rota) r.confirmar(de);
      return;
    }
    // A rota, inclusive a chave pública, só vem da ligação com quem apresenta.
    if (t.presenterId.toLowerCase() !== de) return;
    if (x.t === "fim") {
      if (r?.rota === x.rota) this.#soltar(id);
      return;
    }
    if (x.t !== "rota" || !conviteValido(x, voz().localId ?? "", de) ||
        !this.#permitida(t, x.via === null, !!x.leitura)) return;
    if (r?.rota === x.rota) { r.renovar(); return; }
    if (r) this.#soltar(id);
    const nova = new Recepcao(this.#malha, de, x, () => {
      const atual = tela(id);
      return atual ? this.#oferta(atual) : 0;
    }, this.#credito, {
      exibir: trilha => {
        if (this.#recebendo.get(id) !== nova || tela(id)?.oculto !== false) return;
        const som = this.#malha.telaRecebida(de)?.getAudioTracks()[0];
        guardarTelaRecebida(de, new MediaStream(som ? [trilha, som] : [trilha]));
        informar(id, { recebendoViaPar: true });
        voz().telaChegou(id);
        voz().telaDoParChegou();
      },
      repassando: n => informar(id, { repassando: n }),
      falhou: () => {
        if (this.#recebendo.get(id) !== nova) return;
        this.#indisponivel.add(id);
        this.#soltar(id);
      },
    });
    this.#recebendo.set(id, nova);
  }

  #soltar(id: string): void {
    const r = this.#recebendo.get(id);
    if (!r) return;
    this.#recebendo.delete(id);
    r.fechar();
    const t = tela(id);
    if (!t) return;
    if (t.recebendoViaPar) {
      // O som continua na linha direta mesmo durante a troca do vídeo.
      const direta = this.#malha.telaRecebida(t.presenterId);
      if (direta && vendo(t)) guardarTelaRecebida(t.presenterId, direta);
      else esquecerTelaRecebida(t.presenterId);
      this.#malha.rearmarVideo(t.presenterId, "tela");
      voz().telaDoParChegou();
    }
    informar(id, { recebendoViaPar: false, repassando: 0 });
  }

  cancelar(id: string): void {
    this.#soltar(id);
    this.#indisponivel.delete(id);
    this.#avisadas.delete(id);
    this.#pausas.delete(id);
  }

  #retomar(t: ActiveShare): void {
    this.#pausas.delete(t.sessionId);
    informar(t.sessionId, { semBanda: false });
    if (!vendo(t) || t.recebendoViaPar) return;
    const direta = this.#malha.telaRecebida(t.presenterId);
    if (direta) {
      guardarTelaRecebida(t.presenterId, direta);
      voz().telaDoParChegou();
    }
    this.#malha.rearmarVideo(t.presenterId, "tela");
    if (t.phase === "starting") agendarTimeoutDeInicio(t.sessionId);
  }

  #verificar(): void {
    for (const [id, ate] of this.#pausas) {
      const t = tela(id);
      if (!t?.semBanda) this.#pausas.delete(id);
      else if (performance.now() >= ate) this.#retomar(t);
    }
    for (const [id, r] of this.#recebendo) {
      const t = tela(id);
      if (!t || r.validade < performance.now() || !this.#permitida(t, r.raiz, r.comLeitura) ||
          !this.#malha.podeDistribuir(r.via)) this.#soltar(id);
    }
  }

  #avisar(t: ActiveShare): void {
    const r = this.#recebendo.get(t.sessionId);
    const k = this.#oferta(t);
    const ativa = vendo(t) || k > 0;
    // Mesmo quando não assiste, sinalizar a retirada da oferta sem esperar o prazo.
    if (!ativa && !this.#avisadas.has(t.sessionId)) return;
    if (this.#malha.enviarDados(t.presenterId, JSON.stringify({
      t: "oferta", s: t.sessionId, vendo: vendo(t), k,
      aceita: temCodec() && !this.#indisponivel.has(t.sessionId), visivel: visivel(t),
      rota: r?.rota, n: r?.n,
    }))) {
      if (ativa) this.#avisadas.add(t.sessionId);
      else this.#avisadas.delete(t.sessionId);
    }
  }

  #cameras(agora: number): void {
    const altura = this.#malha.alturaDaCamera;
    if (altura === null) return;
    const maximos = new Map<string, number>();
    for (const id of this.#malha.pares()) {
      const pedido = this.#camera.get(id);
      const tamanho = pedido && agora - pedido.em < 4500 ? pedido.tamanho : 2;
      maximos.set(id, [0, 150, 1200][tamanho]!);
    }
    const cotas = repartir(maximos, this.#cotas().cameras);
    this.#malha.ajustarCameras(new Map([...cotas].map(([id, k]) => [id, k ? perfilDeVideo(k, altura) : { maxBitrate: 0 }])));
  }

  ronda(recalcular: () => void, forcar = false): void {
    const agora = performance.now();
    if (!this.#malha.sessionId || (!forcar && agora < this.#proxima)) return;
    this.#proxima = agora + 900;
    this.#verificar();
    const s = voz();
    const eu = s.localId?.toLowerCase();
    for (const t of s.shares) if (t.presenterId.toLowerCase() !== eu) this.#avisar(t);
    for (const p of s.participants) if (p.cameraOn && p.identityId !== eu) {
      this.#malha.enviarDados(p.identityId, JSON.stringify({ t: "camera", v: destaque(p.identityId) }));
    }
    for (const [k, p] of this.#camera) if (agora - p.em > 4500) this.#camera.delete(k);
    // Não pedir estatísticas de todas as ligações a quem só assiste ou ignorou o anúncio.
    const opt = preferencias().colaborar;
    const podeAjudar = opt !== "nunca" && s.shares.some(t => opt === "chamada" || assistindo(t));
    if (!this.#enviando && !podeAjudar && this.#malha.alturaDaCamera === null) return;
    this.#cameras(agora);
    recalcular();
    if (this.#medindo) return;
    const geracao = this.#geracao;
    this.#medindo = true;
    void this.#malha.medirRede().then(m => {
      if (geracao !== this.#geracao) return;
      this.#medicoes = m;
      this.#enviando?.envio.medir(m);
      this.#banda.medir(m, preferencias());
    }).catch(() => undefined).finally(() => { this.#medindo = false; });
  }

  sair(): void {
    this.#geracao++;
    this.parar();
    for (const id of this.#recebendo.keys()) this.#soltar(id);
    this.#indisponivel.clear();
    this.#avisadas.clear();
    this.#pausas.clear();
    this.#camera.clear();
    this.#medicoes.clear();
    this.#banda = new Banda();
    this.#credito = new Credito();
    this.#proxima = 0;
  }
}
