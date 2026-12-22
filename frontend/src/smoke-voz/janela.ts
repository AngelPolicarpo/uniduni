/**
 * Driver do renderer para o smoke de voz de duas pontas (B45) — `app/scripts/smoke-voz.*`.
 *
 * **O que aqui é REAL: a malha inteira.** A `MalhaDeVoz` é a do produto (`live/voz.ts`) —
 * tickets, anti-glare, repetição de oferta, limpeza de reentrada, ICE restart — sobre o
 * cliente IPC-R real (`ipc/client.ts`) e os comandos reais de §15.4 (`ipc/api.ts`), contra o
 * utility REAL do produto (`dist/utility/index.js`). O `RTCPeerConnection` é o do Chromium.
 * O que é de mentira: o main (sem UI do produto) e o dispositivo de áudio
 * (`--use-fake-device-for-media-stream`).
 *
 * Como no produto, a página é a dona da porta IPC-R: TODO comando (setup e voz) sai daqui.
 * O main comanda a ORDEM por `ipcRenderer` e as marcações de veredito voltam por ele.
 *
 * Este arquivo NÃO entra no bundle do produto: nada do app importa `src/smoke-voz/` — o
 * build dele é separado (`vite.smoke-voz.config.ts`), disparado pelo próprio smoke.
 *
 * **A tela (§17.5, emenda de 2026-12-07, B37).** A `EstrelaDeTela` também é a do produto,
 * sobre a mesma malha; só a captura é um `<canvas>` em vez de `getDisplayMedia`, porque o
 * seletor do sistema não existe sob Xvfb. Ela mede o "Ocultar" de quem assiste de ponta a
 * ponta: `share.leave` → o host tira da audiência → `share.health` sem aquela chave →
 * `replaceTrack(null)` em quem apresenta → zero byte no m-line 2 de quem ocultou.
 *
 * **A câmera (§17.2, emenda de 2026-12-07, B42).** `CameraDaChamada` é a do produto, nas duas
 * malhas, e a captura é o `getUserMedia({video})` do produto sobre a câmera falsa do Chromium
 * (`--use-fake-device-for-media-stream`). O que se mede é o contrato que a malha tem com
 * quem desenha: a imagem chega pelo m-line 1, `aoChegarVideo`/`aoSumirVideo` dizem quando há
 * e quando deixou de haver, e — numa comunidade — o roster do host ecoa o `cameraOn`. Na
 * conversa direta não há roster: o que diz "ele desligou" é só a malha, e o `ativo` abaixo
 * é a mesma regra de `dmVoz.ts` (chegou acende, sumiu apaga). A tela da conversa direta vem
 * pela `TelaDaDm` real, com o mesmo `<canvas>` da estrela.
 *
 * **Modo relay (`?relay=1`, `smoke:relay` — §17.3, emenda de 2026-12-06).** Toda
 * `RTCPeerConnection` nasce com `iceTransportPolicy: "relay"`, e todo `setConfiguration`
 * da malha (escalada de fase, renovação de credencial) é forçado ao mesmo: o Chromium só
 * coleta candidato `relay`, então a chamada só fecha se o relay pelo túnel funcionar. A
 * segunda malha é a da conversa direta, ligada como `live/dmVoz.ts` a liga no produto.
 */
import { CameraDaChamada } from "../live/camera";
import { TelaDaDm } from "../live/dmTela";
import { EstrelaDeTela } from "../live/tela";
import { MalhaDeVoz, type OrigemDaTrilha } from "../live/voz";
import { api, cliente } from "../ipc/api";
import type { RendererPort } from "../ipc/frames";

const papel = new URLSearchParams(location.search).get("papel") ?? "A";
const soRelay = new URLSearchParams(location.search).get("relay") === "1";
const rotulo = (marca: string, valor: unknown = "") =>
  console.log(`SMOKE_VOZ:${papel}:${marca}=${valor}`);

/**
 * A forma ESTRUTURAL do `ipcRenderer` — só o que este driver usa. O `@types/electron` não
 * entra no tsconfig do renderer (o produto não fala com o `ipcRenderer` direto: quem faz a
 * ponte é o preload), e arrastá-lo para cá pelo namespace global obrigaria o build do
 * produto a conhecer o Electron por causa de um smoke.
 */
interface CanalDoMain {
  on(canal: string, ouvinte: (ev: { ports: readonly MessagePort[] }, ...args: never[]) => void): void;
  on(canal: string, ouvinte: (ev: unknown, m: OpDoMain) => void): void;
  send(canal: string, ...args: unknown[]): void;
}

interface OpDoMain {
  readonly id: number;
  readonly op: string;
  readonly arg?: Record<string, unknown>;
}

const { ipcRenderer } = (window as unknown as {
  require: (m: string) => { ipcRenderer: CanalDoMain };
}).require("electron");

// ─── A malha real ───────────────────────────────────────────────────────────────────────

const pcsVivos: RTCPeerConnection[] = [];
let pcsCriados = 0;

const midia = {
  capturar: async (deviceId: string) =>
    await navigator.mediaDevices.getUserMedia({
      audio: deviceId === "default" ? true : { deviceId: { exact: deviceId } },
    }),
  conexao: (config: RTCConfiguration) => {
    pcsCriados++;
    const pc = new RTCPeerConnection(soRelay ? { ...config, iceTransportPolicy: "relay" } : config);
    if (soRelay) {
      // A malha reconfigura na escalada de fase e na renovação: sem isto, o primeiro
      // `setConfiguration` devolveria a política a `all` e o smoke mediria o caminho direto.
      const original = pc.setConfiguration.bind(pc);
      pc.setConfiguration = (c?: RTCConfiguration) => original({ ...c, iceTransportPolicy: "relay" });
      pc.addEventListener("iceconnectionstatechange", () => rotulo("ICE_ESTADO", pc.iceConnectionState));
    }
    // O que o TURN/STUN respondeu de errado, por servidor: sem isto, um relay que não aloca é
    // só "o candidato não apareceu".
    pc.addEventListener("icecandidateerror", (e) => {
      const ev = e as RTCPeerConnectionIceErrorEvent;
      rotulo("ICE_ERRO", `${ev.errorCode} ${ev.errorText} · ${ev.url} · ${ev.address ?? "?"}:${ev.port ?? "?"}`);
    });
    pc.addEventListener("icecandidate", (e) => {
      if (e.candidate !== null) rotulo("CANDIDATO", `${e.candidate.type} ${e.candidate.address ?? ""}:${e.candidate.port ?? ""}`);
    });
    pcsVivos.push(pc);
    return pc;
  },
};

/**
 * O que a malha contou a quem desenha vídeo, por malha. `ativo` é a regra de `dmVoz.ts`
 * (`videoDoParChegou`/`videoDoParSumiu`): a única evidência de câmera e tela numa conversa
 * direta, onde não há roster (§31.15).
 */
interface RegistroDeVideo {
  chegou: Record<OrigemDaTrilha, number>;
  sumiu: Record<OrigemDaTrilha, number>;
  ativo: Record<OrigemDaTrilha, boolean>;
}
const novoRegistro = (): RegistroDeVideo => ({
  chegou: { camera: 0, tela: 0 },
  sumiu: { camera: 0, tela: 0 },
  ativo: { camera: false, tela: false },
});
const video = { comunidade: novoRegistro(), dm: novoRegistro() };
function registrarVideo(onde: "comunidade" | "dm", origem: OrigemDaTrilha, chegou: boolean): void {
  const r = video[onde];
  if (chegou) r.chegou[origem]++;
  else r.sumiu[origem]++;
  r.ativo[origem] = chegou;
  rotulo(`${onde === "dm" ? "DM_" : ""}VIDEO_${chegou ? "CHEGOU" : "SUMIU"}`, origem);
}

/** O `cameraOn` que o host ecoou no roster, por prefixo de chave — a palavra da comunidade. */
const cameraNoRoster: Record<string, boolean> = {};

const malha = new MalhaDeVoz(
  {
    join: (a) => api.voiceJoin(a),
    leave: () => api.voiceLeave(),
    signal: (a) => api.voiceSignal(a),
  },
  midia,
  {
    aoMudarPar: (peerHex, estado) => rotulo(`PAR_${estado.toUpperCase()}`, peerHex.slice(0, 8)),
    aoChegarAudio: (peerHex, stream) => tocar(peerHex, stream),
    aoChegarVideo: (_peerHex, _stream, _track, origem) => registrarVideo("comunidade", origem, true),
    aoSumirVideo: (_peerHex, origem) => registrarVideo("comunidade", origem, false),
    aoFalhar: (motivo) => {
      rotulo("AOFALHAR", motivo);
      void despejar();
    },
    aoSair: () => rotulo("SAIU"),
  },
);

/** A conversa da chamada de DM corrente — o `corrente` de `live/dmVoz.ts`. */
let conversaDm: string | null = null;

/**
 * A malha da conversa direta, com a porta que `live/dmVoz.ts` monta: `communityId` e
 * `channelId` carregam o `conversationId` (§31.14), o roster é o par, e quem autoriza é o
 * cabo (§31.15).
 */
const malhaDm = new MalhaDeVoz(
  {
    join: async (a) => {
      const r = await api.dmCallJoin(a.communityId);
      return {
        sessionId: r.sessionId,
        roster: [{ keyHex: r.peerKey }],
        iceServers: r.iceServers,
        tickets: [],
        autorizacaoPorTransporte: true,
        // A mesma marca de `dmVoz.ts` (§17.2, emenda de 2026-12-07).
        presencaPelaDirecao: true,
      };
    },
    leave: () => (conversaDm === null ? Promise.resolve({}) : api.dmCallLeave(conversaDm)),
    signal: (a) =>
      conversaDm === null
        ? Promise.resolve({})
        : api.dmSignal({
            conversationId: conversaDm,
            ...(a.sdp !== undefined ? { sdp: a.sdp } : {}),
            ...(a.ice !== undefined ? { ice: a.ice } : {}),
          }),
  },
  midia,
  {
    aoMudarPar: (peerHex, estado) => rotulo(`DM_PAR_${estado.toUpperCase()}`, peerHex.slice(0, 8)),
    aoChegarAudio: (peerHex, stream) => tocar(peerHex, stream),
    aoChegarVideo: (_peerHex, _stream, _track, origem) => registrarVideo("dm", origem, true),
    aoSumirVideo: (_peerHex, origem) => registrarVideo("dm", origem, false),
    aoFalhar: (motivo) => {
      rotulo("DM_AOFALHAR", motivo);
      void despejar();
    },
    aoSair: () => rotulo("DM_SAIU"),
  },
);

// ─── A tela (§17.5) ─────────────────────────────────────────────────────────────────────

/** A sessão de tela que outra ponta anunciou e esta assiste — o `share.started` de §15.5. */
let telaAnunciada: string | null = null;

/**
 * A "tela" capturada: um `<canvas>` que muda a cada quadro. Conteúdo parado não gera quadro
 * novo, e o que este smoke mede é byte chegando — uma imagem estática faria o "parou" do
 * ocultar indistinguível do "não há o que mandar".
 */
function capturaDeCanvas(): MediaStream {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");
  let x = 0;
  setInterval(() => {
    if (ctx === null) return;
    ctx.fillStyle = "#123";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#e83";
    ctx.fillRect(x, 120, 120, 120);
    x = (x + 9) % (canvas.width - 120);
  }, 50);
  return canvas.captureStream(20);
}

const estrela = new EstrelaDeTela(
  {
    start: (a) => api.shareStart(a).then((r) => ({ sessionId: r.sessionId })),
    stop: (a) => api.shareStop(a),
    join: (a) => api.shareJoin(a),
    leave: (a) => api.shareLeave(a),
    setQuality: (a) => api.shareSetQuality(a),
    report: (a) => api.shareReport(a),
  },
  {
    pares: () => malha.pares(),
    enviarTrilha: (par, track, stream) => malha.enviarTrilha(par, track, stream),
    viaRelay: (par) => malha.viaRelay(par),
  },
  {
    // O main deste smoke não tem `setDisplayMediaRequestHandler`: a captura é local.
    declararSessao: async () => undefined,
    capturar: async () => capturaDeCanvas(),
  },
  {
    aoFalhar: (motivo) => rotulo("TELA_FALHOU", motivo),
    aoEncerrarNaFonte: () => rotulo("TELA_FIM_NA_FONTE"),
  },
);

// ─── A câmera (§17.2) e a tela da conversa direta (§31.15) ──────────────────────────────

/** A captura do produto (`sincronizacao.ts`, `dmVoz.ts`), sobre a câmera falsa do Chromium. */
const capturarCamera = async (deviceId: string) =>
  await navigator.mediaDevices.getUserMedia({
    video: deviceId === "default" ? true : { deviceId: { exact: deviceId } },
  });

const camera = new CameraDaChamada(
  {
    definirVideoLocal: (track, stream) => malha.definirVideoLocal(track, stream),
    removerVideoLocal: () => malha.removerVideoLocal(),
  },
  { capturar: capturarCamera },
  { aoEncerrarNaFonte: () => rotulo("CAMERA_FIM_NA_FONTE") },
);

const cameraDm = new CameraDaChamada(
  {
    definirVideoLocal: (track, stream) => malhaDm.definirVideoLocal(track, stream),
    removerVideoLocal: () => malhaDm.removerVideoLocal(),
  },
  { capturar: capturarCamera },
  { aoEncerrarNaFonte: () => rotulo("DM_CAMERA_FIM_NA_FONTE") },
);

const telaDm = new TelaDaDm(
  {
    pares: () => malhaDm.pares(),
    enviarTrilha: (par, track, stream) => malhaDm.enviarTrilha(par, track, stream),
    viaRelay: (par) => malhaDm.viaRelay(par),
  },
  {
    // O main deste smoke não tem `setDisplayMediaRequestHandler`: a captura é local.
    declararSessao: async () => undefined,
    capturar: async () => capturaDeCanvas(),
  },
  { aoEncerrarNaFonte: () => rotulo("DM_TELA_FIM_NA_FONTE") },
);

/**
 * Bytes de VÍDEO recebidos num m-line de §17.2 — `1` câmera, `2` tela —, pela posição, como o
 * vigia do produto lê. `bytesReceived` não conta cabeçalho nem preenchimento: depois do
 * `replaceTrack(null)` do outro lado, o que sobra aqui é zero.
 */
async function medirVideo(mid: "1" | "2"): Promise<number> {
  const somar = async (): Promise<number> => {
    let total = 0;
    for (const pc of pcsVivos) {
      if (pc.connectionState !== "connected") continue;
      const relatorio = await pc.getStats();
      relatorio.forEach((s) => {
        const r = s as RTCStats & { type?: string; kind?: string; mid?: string; bytesReceived?: number };
        if (r.type === "inbound-rtp" && r.kind === "video" && r.mid === mid) total += r.bytesReceived ?? 0;
      });
    }
    return total;
  };
  const antes = await somar();
  await new Promise((r) => setTimeout(r, 3_000));
  const depois = await somar();
  return Math.max(0, depois - antes);
}

/** O que cada conexão viva sabe do ICE — a evidência quando a chamada não fecha. */
async function despejar(): Promise<void> {
  for (const pc of pcsVivos) {
    rotulo("PC", `ice=${pc.iceConnectionState} coleta=${pc.iceGatheringState} sinal=${pc.signalingState}`);
    const st = await pc.getStats();
    st.forEach((r) => {
      const x = r as RTCStats & Record<string, unknown>;
      if (x.type === "candidate-pair") rotulo("STAT_PAR", `${x.state} nominated=${x.nominated} req=${x.requestsSent} resp=${x.responsesReceived} ${x.localCandidateId}→${x.remoteCandidateId}`);
      if (x.type === "local-candidate" || x.type === "remote-candidate") rotulo("STAT_CAND", `${x.type} ${x.id} ${x.candidateType} ${x.address}:${x.port}`);
    });
  }
}

/** O `<audio>` por par — o caminho do produto (`sincronizacao.tocar`), sem `<audio>` inventado. */
function tocar(peerHex: string, stream: MediaStream): void {
  const el = new Audio();
  el.autoplay = true;
  el.srcObject = stream;
  el.dataset.peer = peerHex;
  void el.play().catch(() => undefined);
}

let ultimaIdentidade: string | null = null;

/** Entrar de verdade: o `voice.join` de §15.4 e a malha abrindo contra o roster real. */
async function entrar(communityId: string, channelId: string): Promise<void> {
  await malha.entrar({
    communityId,
    channelId,
    // §15.6 — `IdentityDto.key` É a chave pública hex que o §15.4 chama de `euHex`
    // (`adaptadores.identidade`: `id: d.key`).
    euHex: await minhaChave(),
    microfoneId: "default",
    agora: Date.now(),
  });
}

async function minhaChave(): Promise<string> {
  if (ultimaIdentidade === null) {
    const ident = await cliente.request("query.identity");
    ultimaIdentidade = (ident as { key?: string }).key ?? null;
  }
  if (ultimaIdentidade === null) throw new Error("sem identidade local");
  return ultimaIdentidade;
}

/** Entrar na chamada da conversa direta pela malha real — o `subirMalha` de `dmVoz.ts`. */
async function entrarDm(conversationId: string): Promise<void> {
  conversaDm = conversationId;
  await malhaDm.entrar({
    communityId: conversationId,
    channelId: conversationId,
    euHex: await minhaChave(),
    microfoneId: "default",
    agora: Date.now(),
  });
}

/**
 * O par de candidatos que cada conexão viva ESCOLHEU — `local`/`remoto` são os tipos
 * (`host`, `srflx`, `relay`). É o veredito do modo relay: conectar não basta, o par
 * selecionado tem de ser relayado dos dois lados.
 */
async function parSelecionado(): Promise<Array<{ local: string; remoto: string }>> {
  const pares: Array<{ local: string; remoto: string }> = [];
  for (const pc of pcsVivos) {
    if (pc.connectionState !== "connected") continue;
    const stats = await pc.getStats();
    const porId = new Map<string, RTCStats & Record<string, unknown>>();
    stats.forEach((s) => porId.set(s.id, s as RTCStats & Record<string, unknown>));
    let parId: string | undefined;
    stats.forEach((s) => {
      const r = s as RTCStats & { type?: string; selectedCandidatePairId?: string };
      if (r.type === "transport" && r.selectedCandidatePairId !== undefined) parId = r.selectedCandidatePairId;
    });
    const par = parId === undefined ? undefined : porId.get(parId);
    if (par === undefined) continue;
    const local = porId.get(String(par["localCandidateId"]));
    const remoto = porId.get(String(par["remoteCandidateId"]));
    pares.push({ local: String(local?.["candidateType"] ?? "?"), remoto: String(remoto?.["candidateType"] ?? "?") });
  }
  return pares;
}

/**
 * Estado ESTRUTURAL da malha nesta ponta. `conectados` lê o `connectionState` real dos
 * PCs: é o que o main usa como veredito de "a chamada fechou" — e o que prova que trocar
 * de canal e reentrar não deixam conexão velha para trás (B45/§97).
 */
function estado(): { pares: number; pcs: number; conectados: number } {
  return {
    pares: malha.pares().length,
    pcs: pcsCriados,
    conectados: pcsVivos.filter((pc) => pc.connectionState === "connected").length,
  };
}

/**
 * Bytes de áudio RECEBIDOS somados sobre os PCs vivos, medidos num intervalo. É o oráculo
 * de "a mídia realmente flui": negociação fechada sem mídia não contam — `inbound-rtp`
 * com bytes crescendo é o som do outro lado chegando (DTLS decifrado, Opus decodado).
 */
async function medirFluxo(): Promise<number> {
  const somar = async (): Promise<number> => {
    let total = 0;
    for (const pc of pcsVivos) {
      if (pc.connectionState !== "connected") continue;
      const relatorio = await pc.getStats();
      relatorio.forEach((s) => {
        const r = s as RTCStats & { type?: string; kind?: string; bytesReceived?: number };
        if (r.type === "inbound-rtp" && r.kind === "audio") total += r.bytesReceived ?? 0;
      });
    }
    return total;
  };
  const antes = await somar();
  await new Promise((r) => setTimeout(r, 3_000));
  const depois = await somar();
  return Math.max(0, depois - antes);
}

// ─── A porta IPC-R e o despacho de operações que o main pede ────────────────────────────

async function executar(op: string, a: Record<string, unknown>): Promise<unknown> {
  switch (op) {
    case "cmd":
      return await cliente.request(a.cmd as string, a.arg);
    case "voz.entrar":
      await entrar(a.communityId as string, a.channelId as string);
      return estado();
    case "voz.estado":
      return estado();
    case "voz.medirFluxo":
      return { bytes: await medirFluxo() };
    case "voz.sair":
      await malha.sair();
      return estado();
    case "voz.parSelecionado":
      return await parSelecionado();
    case "eu":
      return { key: await minhaChave() };
    case "dm.entrar":
      await entrarDm(a.conversationId as string);
      return estado();
    case "tela.apresentar": {
      const r = await estrela.apresentar({
        communityId: a.communityId as string,
        channelId: a.channelId as string,
        euHex: await minhaChave(),
        quality: "low",
      });
      return { sessionId: r.sessionId };
    }
    case "tela.servidos":
      return { n: estrela.espectadores.length };
    case "tela.medir":
      return { bytes: await medirVideo("2") };
    case "video.medir":
      return { bytes: await medirVideo(a.mid === "1" ? "1" : "2") };
    case "video.estado":
      return a.dm === true ? video.dm : video.comunidade;
    case "video.roster":
      return cameraNoRoster;
    case "camera.ligar":
      // A ordem do produto (§93.3): captura primeiro, aviso ao host depois. Numa DM não há
      // host a avisar (§31.15).
      if (a.dm === true) {
        await cameraDm.ligar("default");
      } else {
        await camera.ligar("default");
        await api.voiceSetSelf({ cameraOn: true });
      }
      return {};
    case "camera.desligar":
      if (a.dm === true) {
        await cameraDm.desligar();
      } else {
        await camera.desligar();
        await api.voiceSetSelf({ cameraOn: false });
      }
      return {};
    case "dmTela.iniciar":
      await telaDm.iniciar({ conversationId: a.conversationId as string, kind: "screen", audio: false });
      return { transmitindo: telaDm.transmitindo };
    case "dmTela.parar":
      await telaDm.parar();
      return {};
    case "tela.ocultar":
      if (telaAnunciada === null) throw new Error("nenhuma tela anunciada");
      await estrela.deixarDeAssistir(telaAnunciada);
      return {};
    case "tela.mostrar":
      if (telaAnunciada === null) throw new Error("nenhuma tela anunciada");
      await estrela.assistir(telaAnunciada);
      return {};
    case "tela.parar":
      await estrela.parar();
      return {};
    default:
      throw new Error(`op desconhecida: ${op}`);
  }
}


/**
 * Os eventos de §15.5 que ALIMENTAM a malha. Sem eles a `MalhaDeVoz` é surda: o `voice.join`
 * responde o roster do instante da entrada, mas quem chega depois só existe no `voice.roster`,
 * a oferta do outro lado só chega por `voice.signal` e sem `voice.tickets` o passo 4 de §17.4
 * recusa abrir a conexão. É a mesma ligação que `sincronizacao.configurarVoz` faz no produto —
 * recortada ao que a malha consome, porque aqui não há store nem tela para atualizar.
 *
 * Assinar depois do `hello` é de propósito: antes dele o cliente ainda não tem época, e é o
 * `attach`/`hello` que define a porta sobre a qual o `sub` viaja.
 */
function assinarVoz(): void {
  cliente.subscribe("voice.roster", (d) => {
    const dado = d as { participants?: Array<{ keyHex: string; cameraOn?: boolean }> };
    if (!Array.isArray(dado.participants)) return;
    rotulo("ROSTER", dado.participants.map((p) => p.keyHex.slice(0, 8)).join(","));
    for (const p of dado.participants) cameraNoRoster[p.keyHex.slice(0, 8).toLowerCase()] = p.cameraOn === true;
    malha.aplicarRoster(dado.participants);
  });

  cliente.subscribe("voice.signal", (d) => {
    malha
      .aplicarSinal(d as { peerKey: string; ticketId: string; sdp?: string; ice?: string })
      .catch((e) => rotulo("SINAL_RECUSADO", (e as { code?: string })?.code ?? String(e)));
  });

  cliente.subscribe("voice.tickets", (d) => {
    const dado = d as {
      tickets?: Parameters<typeof malha.aplicarTickets>[0];
      iceServers?: RTCIceServer[];
    };
    if (Array.isArray(dado.tickets)) {
      rotulo("TICKETS", dado.tickets.length);
      malha.aplicarTickets(dado.tickets, Date.now());
    }
    if (Array.isArray(dado.iceServers)) malha.aplicarIceServers(dado.iceServers);
  });

  // §97.1 — a revogação da sessão ANTIGA chega para quem acabou de entrar na NOVA. O recorte
  // por sessão é a correção que este smoke exercita na troca de canal; sem ele, o eco da
  // sessão velha derrubaria a chamada recém-aberta.
  cliente.subscribe("voice.revoked", (d) => {
    const dado = d as { targetKey?: string; sessionId?: string };
    if (dado.sessionId !== undefined && malha.sessionId !== dado.sessionId) return;
    if (malha.entrando) return;
    if (malha.sessionId === null) return;
    const alvo = dado.targetKey?.toLowerCase();
    if (alvo !== undefined && ultimaIdentidade !== null && alvo !== ultimaIdentidade.toLowerCase()) {
      malha.aplicarRoster(malha.pares().filter((p) => p.toLowerCase() !== alvo).map((keyHex) => ({ keyHex })));
      return;
    }
    rotulo("REVOGADA");
    void malha.sair().catch((e) => rotulo("SAIR_FALHOU", String(e)));
  });

  // §31.16.2 — os dois eventos de mídia da conversa direta, como `assinarDmVoz` os liga.
  cliente.subscribe("dm.signal", (d) => {
    const ev = d as { conversationId: string; peerKey: string; sdp?: string; ice?: string };
    if (conversaDm === null || ev.conversationId !== conversaDm) return;
    void malhaDm
      .aplicarSinal({
        peerKey: ev.peerKey,
        ticketId: "",
        ...(ev.sdp !== undefined ? { sdp: ev.sdp } : {}),
        ...(ev.ice !== undefined ? { ice: ev.ice } : {}),
      })
      .catch((e) => rotulo("DM_SINAL_RECUSADO", (e as { code?: string })?.code ?? String(e)));
  });
  cliente.subscribe("dm.callState", (d) => {
    const ev = d as { conversationId: string; on: boolean; iceServers?: RTCIceServer[] };
    rotulo("DM_ESTADO", `${ev.on ? "on" : "off"} · ${ev.iceServers?.length ?? 0} servidor(es)`);
    if (ev.conversationId !== conversaDm || !ev.on) return;
    if (ev.iceServers !== undefined) malhaDm.aplicarIceServers(ev.iceServers);
  });

  // §15.5 — a tela, como `sincronizacao.ts` a liga: quem não apresenta entra na audiência
  // ao ver o anúncio, e quem apresenta serve exatamente a audiência que `share.health` diz.
  cliente.subscribe("share.started", (d) => {
    const dado = d as { sessionId?: string; presenterKey?: string };
    if (typeof dado.sessionId !== "string" || typeof dado.presenterKey !== "string") return;
    if (ultimaIdentidade !== null && dado.presenterKey.toLowerCase() === ultimaIdentidade.toLowerCase()) return;
    telaAnunciada = dado.sessionId;
    rotulo("TELA_ANUNCIADA", dado.sessionId.slice(0, 8));
    void estrela
      .assistir(dado.sessionId)
      .catch((e) => rotulo("TELA_JOIN_RECUSADO", (e as { code?: string })?.code ?? String(e)));
  });
  cliente.subscribe("share.health", (d) => {
    const dado = d as { viewers?: Array<{ key: string; quality: "high" | "balanced" | "low" }> };
    if (!Array.isArray(dado.viewers)) return;
    const viewers = dado.viewers;
    rotulo("TELA_AUDIENCIA", viewers.length);
    void estrela.atualizarEspectadores(viewers.map((v) => v.key)).then(() => estrela.aplicarSaude(viewers));
  });

  cliente.subscribe("voice.failed", (d) => {
    const dado = d as { reason?: string; sessionId?: string };
    if (dado.sessionId !== undefined && malha.sessionId !== dado.sessionId) return;
    if (dado.sessionId !== undefined && malha.entrando) return;
    rotulo("FALHOU", dado.reason ?? "sem motivo");
    void malha.sair().catch((e) => rotulo("SAIR_FALHOU", String(e)));
  });
}

/**
 * A porta IPC-R chega transferida do main — por `webContents.postMessage`, que no produto o
 * preload repassa ao `window` (bridge.ts). Aqui não há preload: quem recebe o canal é o
 * `ipcRenderer` desta página (nodeIntegration), e a porta que vem em `event.ports` é a
 * mesma `MessagePort` padrão que o `cliente.attach` consome.
 */
ipcRenderer.on("voz-port", (ev) => {
  const porta = ev.ports[0];
  if (porta === undefined) return;
  void ligar(porta);
});

async function ligar(porta: MessagePort): Promise<void> {
  cliente.attach(porta as unknown as RendererPort);
  const hello = await cliente.waitForHello(30_000);
  rotulo("PRONTO", `epoch=${hello.epoch} core=${hello.coreVersion.slice(0, 8)}`);
  assinarVoz();

  ipcRenderer.on(`voz-op-${papel}`, async (_e: unknown, m: OpDoMain) => {
    try {
      const r = await executar(m.op, m.arg ?? {});
      ipcRenderer.send(`voz-resp-${papel}`, { id: m.id, r });
    } catch (err) {
      const code = (err as { code?: string }).code;
      ipcRenderer.send(`voz-resp-${papel}`, { id: m.id, erro: code ?? (err as Error).message });
    }
  });

  // O main só transfere a porta quando a página avisa que está escutando — uma corrida
  // a menos para um smoke que tem de rodar igualzinho no CI.
  ipcRenderer.send("voz-pronto", papel);
  rotulo("OUVINDO");
}

rotulo("PAGINA_VIVA");
ipcRenderer.send("voz-pagina-pronta", papel);
