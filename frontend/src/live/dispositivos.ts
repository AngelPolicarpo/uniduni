/**
 * Os dispositivos de áudio e vídeo deste computador — §10, 3.1 ("Dispositivos"). Duas regras:
 *
 * 1. **Enumerar não pede permissão; rotular pede.** Sem permissão o Chromium devolve as
 *    entradas com `label` vazio (e frequentemente uma só por tipo). Então a lista aparece
 *    desde o começo, com nome genérico, e os nomes reais chegam quando a pessoa autorizar —
 *    por um gesto dela, nunca por abrir a tela.
 * 2. **O que a pessoa escolheu e não está ligado agora dá lugar ao padrão do sistema**, e a
 *    escolha continua guardada: o fone que saiu da tomada volta a ser usado quando volta.
 */
import { useCallback, useEffect, useState } from "react";
import { useSettingsStore } from "../store/settingsStore";

export interface Dispositivo {
  value: string;
  label: string;
}

export type EstadoDeDispositivos =
  /** `navigator.mediaDevices` não existe — contexto sem permissão de mídia. */
  | "indisponivel"
  /** Enumerou, mas sem rótulos: falta a pessoa autorizar. */
  | "sem-rotulos"
  | "ok";

export interface Dispositivos {
  microfones: Dispositivo[];
  cameras: Dispositivo[];
  saidas: Dispositivo[];
  estado: EstadoDeDispositivos;
  /**
   * Falta autorizar ESTE tipo — e a pergunta é por tipo porque a permissão é por tipo.
   *
   * `estado` responde pela máquina inteira, e usá-lo nas duas dicas fazia a do microfone
   * continuar pedindo autorização depois de a pessoa já ter autorizado o microfone: bastava
   * a câmera seguir sem rótulo para o estado global continuar `sem-rotulos`.
   */
  semRotulos: (kind: "microphone" | "camera") => boolean;
  /** Atualiza os nomes após uma captura autorizada, sem abrir o dispositivo novamente. */
  recarregar: () => Promise<void>;
}

const PADRAO: Dispositivo = { value: "default", label: "Padrão do sistema" };

const NOME_GENERICO: Record<MediaDeviceKind, string> = {
  audioinput: "Microfone",
  videoinput: "Câmera",
  audiooutput: "Saída de áudio",
};

function agrupar(lista: MediaDeviceInfo[], kind: MediaDeviceKind): Dispositivo[] {
  const doTipo = lista.filter((d) => d.kind === kind);
  const mapeados = doTipo
    // `deviceId` vazio é a entrada-fantasma que o Chromium devolve sem permissão: ela não
    // identifica nada e escolher-la não teria efeito.
    .filter((d) => d.deviceId !== "" && d.deviceId !== "default")
    .map((d, i) => ({
      value: d.deviceId,
      label: d.label !== "" ? d.label : `${NOME_GENERICO[kind]} ${i + 1}`,
    }));
  return [PADRAO, ...mapeados];
}

/** Há dispositivo deste tipo esperando permissão para dizer o próprio nome. */
function faltaRotulo(lista: MediaDeviceInfo[], kind: MediaDeviceKind): boolean {
  return lista.some((d) => d.kind === kind && d.label === "");
}

async function ler(): Promise<{ lista: MediaDeviceInfo[]; estado: EstadoDeDispositivos }> {
  if (typeof navigator === "undefined" || navigator.mediaDevices === undefined) {
    return { lista: [], estado: "indisponivel" };
  }
  try {
    const lista = await navigator.mediaDevices.enumerateDevices();
    // Um só rótulo vazio já significa "ainda não autorizado": o Chromium só preenche todos
    // depois da permissão, nunca alguns.
    const semRotulos = lista.some((d) => d.label === "");
    return { lista, estado: semRotulos ? "sem-rotulos" : "ok" };
  } catch {
    return { lista: [], estado: "indisponivel" };
  }
}

export function useDispositivos(): Dispositivos {
  const [lista, setLista] = useState<MediaDeviceInfo[]>([]);
  const [estado, setEstado] = useState<EstadoDeDispositivos>("sem-rotulos");

  const recarregar = useCallback(async () => {
    const r = await ler();
    setLista(r.lista);
    setEstado(r.estado);
  }, []);

  useEffect(() => {
    void recarregar();
    const md = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
    if (md === undefined) return;
    // Plugar um headset no meio da configuração precisa aparecer sem reabrir a tela.
    const aoMudar = (): void => void recarregar();
    md.addEventListener("devicechange", aoMudar);
    return () => md.removeEventListener("devicechange", aoMudar);
  }, [recarregar]);

  return {
    microfones: agrupar(lista, "audioinput"),
    cameras: agrupar(lista, "videoinput"),
    saidas: agrupar(lista, "audiooutput"),
    estado,
    semRotulos: (kind) => faltaRotulo(lista, kind === "microphone" ? "audioinput" : "videoinput"),
    recarregar,
  };
}

/* ─── O que está ligado ao computador agora ───────────────────────────────── */

let ligados: readonly MediaDeviceInfo[] = [];
const ouvintes = new Set<() => void>();
let vigiando = false;

/** Passa a acompanhar o que se liga e se desliga. Uma vez, na partida. */
export async function vigiarDispositivos(): Promise<void> {
  const md = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (vigiando || md?.addEventListener === undefined) return;
  vigiando = true;
  const olha = async (): Promise<void> => {
    const { lista, estado } = await ler();
    if (estado === "indisponivel") return;
    ligados = lista;
    for (const fn of ouvintes) fn();
  };
  md.addEventListener("devicechange", () => void olha());
  await olha();
}

/** Chamado depois de algo ser ligado ou desligado, com `ligadoAgora` já em dia. */
export function aoMudarDispositivos(fn: () => void): () => void {
  ouvintes.add(fn);
  return () => void ouvintes.delete(fn);
}

/** O dispositivo que vale agora para esta escolha, como o sistema o lista. `null`: não se sabe qual é. */
export function ligadoAgora(kind: MediaDeviceKind, escolhido: string): MediaDeviceInfo | null {
  const doTipo = ligados.filter((d) => d.kind === kind);
  return doTipo.find((d) => d.deviceId === escolhido) ?? doTipo.find((d) => d.deviceId === "default") ?? null;
}

/** Captura o que foi escolhido ou, se ele não está ligado, o padrão do sistema. */
export async function capturarEscolhido(
  escolhido: string,
  pede: (qual: Pick<MediaTrackConstraints, "deviceId">) => Promise<MediaStream>,
): Promise<MediaStream> {
  // `default` não vai como id: o navegador o procuraria entre os dispositivos, e a câmera não tem um com esse nome.
  if (escolhido === "default") return pede({});
  try {
    return await pede({ deviceId: { exact: escolhido } });
  } catch (e) {
    const nome = (e as { name?: string } | null)?.name;
    if (nome !== "OverconstrainedError" && nome !== "NotFoundError") throw e;
    return pede({});
  }
}

/** §10, 3.1 — toca na saída escolhida, ou na do sistema enquanto ela não está ligada. */
export function tocarNaSaida(el: HTMLMediaElement): void {
  const { outputId } = useSettingsStore.getState();
  const certo = ligadoAgora("audiooutput", outputId)?.deviceId ?? outputId;
  const saida = certo === "default" ? "" : certo;
  if (typeof el.setSinkId !== "function" || el.sinkId === saida) return;
  void el.setSinkId(saida).catch((e: unknown) => console.log("[dispositivos] saída não aplicada:", (e as Error).message));
}

/**
 * A escolha guardada, checada contra o que existe agora. Devolve `default` quando ela não está
 * ligada ao computador.
 */
export function escolhaValida(guardado: string, opcoes: Dispositivo[]): string {
  return opcoes.some((o) => o.value === guardado) ? guardado : PADRAO.value;
}

/**
 * §17.5 item 7 — o último recurso do Modo Música, onde o sistema não entrega o próprio som: uma entrada que
 * a pessoa tenha criado para isso (um `module-remap-source`). O Chromium não lista os monitores do PulseAudio
 * nem do PipeWire, para que ninguém ouça o computador por trás de uma permissão de microfone.
 *
 * Só o nome decide, porque não há id estável. Sem permissão os nomes vêm vazios, e a resposta é `null`.
 */
export function acharMonitorDeSistema(lista: readonly MediaDeviceInfo[]): string | null {
  for (const d of lista) {
    if (d.kind !== "audioinput") continue;
    if (d.deviceId === "" || d.deviceId === "default") continue;
    if (/monitor/i.test(d.label)) return d.deviceId;
  }
  return null;
}
