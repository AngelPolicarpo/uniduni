// @vitest-environment jsdom
/**
 * §3.6/U-35 (emenda de 2026-12-08) — `sincronizarPreferencias` numa instalação com várias contas.
 *
 * Cada conta tem a própria cópia das preferências no núcleo (`local_device_pref` mora no
 * `manifest.db` da conta), e uma conta nova responde "volume 100, microfone padrão". O que se
 * afirma: havendo preferência da máquina guardada, ela manda e é espelhada no núcleo da conta;
 * sem nada guardado, o núcleo semeia; a herança do STUN de terceiro é aplicada uma vez, só com
 * identidade e só onde a conta ainda está no default.
 *
 * Verificado por mutação: com `aplicarRemoto(p)` incondicional, "a máquina manda" reprova
 * (o volume vira 100); sem a guarda de `estado === "pronto"`, "sem identidade a herança
 * espera" reprova.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ preferences: vi.fn() }));
vi.mock("../../ipc/api", () => ({ api, cliente: { subscribe: vi.fn() } }));

import { sincronizarPreferencias } from "../sincronizacao";
import { useSessao } from "../sessao";
import { useSettingsStore } from "../../store/settingsStore";
import { guardarHerancaDaContaNova, lerHerancaDaContaNova } from "../../store/persistenciaPorConta";

function prefs(o: { device?: Record<string, unknown>; stun?: { enabled: boolean; source: string } } = {}) {
  return {
    device: o.device ?? { inputVolume: 100, outputVolume: 100 },
    notifications: { enabled: true, byCommunity: [] },
    channels: [],
    relayConsent: [],
    participantVolumes: [],
    network: { thirdPartyStun: { servers: [], ...(o.stun ?? { enabled: true, source: "default" }) }, nonDefault: [] },
  };
}

function porta() {
  return {
    setDevice: vi.fn().mockResolvedValue({}),
    setVolume: vi.fn().mockResolvedValue({}),
    setNotifications: vi.fn().mockResolvedValue({}),
    setThirdPartyStun: vi.fn().mockResolvedValue({}),
    diagnosticar: vi.fn(),
    lerRede: vi.fn(),
  };
}

let p: ReturnType<typeof porta>;
beforeEach(() => {
  localStorage.clear();
  p = porta();
  useSettingsStore.getState().configurarEscrita(p);
  useSettingsStore.setState({ microphoneId: "default", cameraId: "default", outputId: "default", inputVolume: 80, outputVolume: 100 });
  useSessao.setState({ estado: "pronto" });
  api.preferences.mockReset();
});

describe("dispositivos e volumes são da máquina", () => {
  it("com a máquina guardada, ela manda e o núcleo da conta recebe a cópia", async () => {
    useSettingsStore.setState({ microphoneId: "mic-usb", inputVolume: 70 });
    api.preferences.mockResolvedValue(prefs({ device: { inputVolume: 100, outputVolume: 100 } }));
    await sincronizarPreferencias();
    const s = useSettingsStore.getState();
    expect(s.microphoneId).toBe("mic-usb");
    expect(s.inputVolume).toBe(70);
    expect(p.setDevice).toHaveBeenCalledWith("microphone", "mic-usb");
    expect(p.setVolume).toHaveBeenCalledWith("input", 70);
    expect(p.setVolume).not.toHaveBeenCalledWith("output", expect.anything());
    expect(p.setDevice).not.toHaveBeenCalledWith("camera", expect.anything());
  });

  it("sem nada guardado na máquina, o núcleo semeia", async () => {
    localStorage.clear();
    api.preferences.mockResolvedValue(prefs({ device: { microphoneId: "mic-do-nucleo", inputVolume: 60, outputVolume: 90 } }));
    await sincronizarPreferencias();
    const s = useSettingsStore.getState();
    expect(s.microphoneId).toBe("mic-do-nucleo");
    expect(s.inputVolume).toBe(60);
    expect(p.setDevice).not.toHaveBeenCalled();
    expect(p.setVolume).not.toHaveBeenCalled();
  });
});

describe("herança do STUN de terceiro na conta nova", () => {
  it("aplica uma vez, com identidade, onde a conta está no default", async () => {
    guardarHerancaDaContaNova({ stunDeTerceiro: false });
    api.preferences.mockResolvedValue(prefs({ stun: { enabled: true, source: "default" } }));
    await sincronizarPreferencias();
    expect(p.setThirdPartyStun).toHaveBeenCalledWith(false);
    expect(lerHerancaDaContaNova()).toBeNull();
  });

  it("sem identidade a herança espera", async () => {
    useSessao.setState({ estado: "sem-identidade" });
    guardarHerancaDaContaNova({ stunDeTerceiro: false });
    api.preferences.mockResolvedValue(prefs({ stun: { enabled: true, source: "default" } }));
    await sincronizarPreferencias();
    expect(p.setThirdPartyStun).not.toHaveBeenCalled();
    expect(lerHerancaDaContaNova()).toEqual({ stunDeTerceiro: false });
  });

  it("escolha da pessoa ou do ambiente não é sobrescrita, e a herança é consumida", async () => {
    guardarHerancaDaContaNova({ stunDeTerceiro: false });
    api.preferences.mockResolvedValue(prefs({ stun: { enabled: true, source: "user" } }));
    await sincronizarPreferencias();
    expect(p.setThirdPartyStun).not.toHaveBeenCalled();
    expect(lerHerancaDaContaNova()).toBeNull();
  });
});
