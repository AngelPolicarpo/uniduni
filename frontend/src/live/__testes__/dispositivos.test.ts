/**
 * Os dispositivos deste computador (§10, 3.1): a escolha de cada um continua guardada quando ele sai da tomada, e enquanto
 * isso vale o do sistema.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { acharMonitorDeSistema, capturarEscolhido, escolhaValida } from "../dispositivos";

const um = (kind: MediaDeviceKind, deviceId: string, label = deviceId, groupId = ""): MediaDeviceInfo =>
  ({ kind, deviceId, label, groupId }) as MediaDeviceInfo;

describe("a escolha guardada", () => {
  const opcoes = [
    { value: "default", label: "Padrão do sistema" },
    { value: "abc123", label: "Microfone USB" },
  ];
  it("vale se ele está ligado, e senão vale o do sistema", () => {
    expect([escolhaValida("abc123", opcoes), escolhaValida("xyz789", opcoes), escolhaValida("abc123", [])]).toEqual(["abc123", "default", "default"]);
  });
});

describe("abrir o que foi escolhido", () => {
  const fluxo = {} as MediaStream;
  const falha = (name: string) => Object.assign(new Error(name), { name });

  it("é ele e nenhum outro; o do sistema não vai por nome, porque a câmera não tem um com esse nome", async () => {
    const pede = vi.fn(async () => fluxo);
    expect(await capturarEscolhido("usb", pede)).toBe(fluxo);
    expect(await capturarEscolhido("default", pede)).toBe(fluxo);
    expect(pede.mock.calls).toEqual([[{ deviceId: { exact: "usb" } }], [{}]]);
  });

  it.each(["OverconstrainedError", "NotFoundError"])("se ele não está ligado (%s), abre o do sistema", async (nome) => {
    const pede = vi.fn(async (_q: object) => fluxo).mockRejectedValueOnce(falha(nome));
    expect(await capturarEscolhido("usb", pede)).toBe(fluxo);
    expect(pede.mock.calls.at(-1)).toEqual([{}]);
  });

  it("se ele está ligado e não abre, não é trocado por outro sem a pessoa saber", async () => {
    const pede = vi.fn(async (_q: object) => fluxo).mockRejectedValueOnce(falha("NotReadableError"));
    await expect(capturarEscolhido("usb", pede)).rejects.toMatchObject({ name: "NotReadableError" });
    expect(pede).toHaveBeenCalledTimes(1);
  });
});

describe("o que se liga e se desliga", () => {
  let ligados: MediaDeviceInfo[] | null;
  let muda: Array<() => void>;
  beforeEach(() => {
    vi.resetModules();
    ligados = [um("audiooutput", "default"), um("audiooutput", "fone"), um("audioinput", "default"), um("audioinput", "usb")];
    muda = [];
    vi.stubGlobal("navigator", {
      mediaDevices: {
        enumerateDevices: async () => {
          if (ligados === null) throw new Error("não agora");
          return ligados;
        },
        addEventListener: (_n: string, f: () => void) => muda.push(f),
      },
    });
    return () => vi.unstubAllGlobals();
  });
  const abre = async () => ({ d: await import("../dispositivos"), s: (await import("../../store/settingsStore")).useSettingsStore });
  const plugou = async (lista: MediaDeviceInfo[] | null): Promise<void> => {
    ligados = lista;
    for (const f of muda) f();
    await new Promise((r) => setTimeout(r, 0));
  };

  it("quem ouve é chamado com a lista já em dia, e a escolha volta a valer quando ele volta", async () => {
    const { d } = await abre();
    const vistos: Array<string | undefined> = [];
    const larga = d.aoMudarDispositivos(() => vistos.push(d.ligadoAgora("audioinput", "usb")?.deviceId));
    expect(d.ligadoAgora("audioinput", "usb")).toBeNull();
    await d.vigiarDispositivos();
    await d.vigiarDispositivos();
    expect(muda.length).toBe(1);
    await plugou([um("audioinput", "default")]);
    await plugou([um("audioinput", "default"), um("audioinput", "usb")]);
    expect(vistos).toEqual(["usb", "default", "usb"]);
    // Uma falha ao olhar não apaga o que se sabia.
    await plugou(null);
    expect([vistos.length, d.ligadoAgora("audioinput", "usb")?.deviceId]).toEqual([3, "usb"]);
    larga();
    await plugou([]);
    expect(vistos.length).toBe(3);
  });

  it("o som sai pela saída escolhida, e pela do sistema enquanto ela está fora", async () => {
    const { d, s } = await abre();
    const el = { sinkId: "", setSinkId: vi.fn(async (id: string) => void (el.sinkId = id)) };
    const toca = () => (d.tocarNaSaida(el as unknown as HTMLMediaElement), el.sinkId);
    s.setState({ outputId: "fone" });
    // Antes de saber o que está ligado, confia na escolha.
    expect(toca()).toBe("fone");
    await d.vigiarDispositivos();
    expect(toca()).toBe("fone");
    await plugou([um("audiooutput", "default")]);
    expect(toca()).toBe("");
    await plugou([um("audiooutput", "default"), um("audiooutput", "fone")]);
    expect(toca()).toBe("fone");
    s.setState({ outputId: "default" });
    expect(toca()).toBe("");
    // Repetir a mesma saída não interrompe o som.
    expect([toca(), el.setSinkId.mock.calls.length]).toEqual(["", 4]);
  });

  it("onde não há como escolher a saída, ou ela é recusada, o som sai pela do sistema", async () => {
    const { d, s } = await abre();
    s.setState({ outputId: "fone" });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    d.tocarNaSaida({} as HTMLMediaElement);
    const setSinkId = vi.fn(() => Promise.reject(new Error("sem permissão")));
    d.tocarNaSaida({ sinkId: "", setSinkId } as unknown as HTMLMediaElement);
    await new Promise((r) => setTimeout(r, 0));
    expect(setSinkId).toHaveBeenCalledTimes(1);
  });
});

describe("o monitor do sistema, onde não há outro jeito de pegar o som do computador (§17.5)", () => {
  it("é achado pelo nome", () => {
    expect(acharMonitorDeSistema([um("audioinput", "mic1", "Microfone USB"), um("audioinput", "mon1", "Monitor of Áudio interno")])).toBe("mon1");
    expect(acharMonitorDeSistema([um("audioinput", "m", "MONITOR OF HDMI")])).toBe("m");
  });
  it("e não se inventa um: o padrão, uma saída, ou um sem nome não servem", () => {
    const lista = [
      um("audioinput", "default", "Monitor do sistema"),
      um("audioinput", "", "Monitor fantasma"),
      um("audiooutput", "out1", "Monitor de saída"),
      um("audioinput", "mic1", ""),
    ];
    expect([acharMonitorDeSistema(lista), acharMonitorDeSistema([])]).toEqual([null, null]);
  });
});
