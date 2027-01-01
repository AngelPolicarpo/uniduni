// @vitest-environment jsdom
/**
 * §3.6/U-35 (emenda de 2026-12-08) — o `localStorage` separado por conta.
 *
 * O que se afirma, com as stores REAIS do produto (cada "documento" é um import novo, como
 * a recarga que a troca de conta faz): uma conta não vê o espelho de comunidades nem o nome de
 * contato da outra; o que é da máquina (microfone, mudo, o volume da música) atravessa
 * a troca; o formato de antes da emenda migra para a `padrao`, e só para ela; esquecer e podar
 * tiram só o que é da conta.
 *
 * Verificado por mutação: com `globais` contendo `dmNomeDoContato`, "o nome de contato não
 * vaza" reprova; sem a condição `conta() === CONTA_PADRAO` na migração, "outra conta nunca
 * herda o legado" reprova.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  armazenamentoPorConta,
  esquecerConta,
  esquecerHerancaDaContaNova,
  guardarHerancaDaContaNova,
  lerHerancaDaContaNova,
  podarContasAusentes,
  preferenciasDaMaquinaGuardadas,
} from "../persistenciaPorConta";

/** Um documento novo na conta dada: módulos recarregados, stores hidratadas do LS. */
async function abrirDocumento(conta: string | null) {
  vi.resetModules();
  (window as unknown as { electron?: unknown }).electron =
    conta === null ? undefined : { contaAtiva: conta, getEpoch: () => 1, on: () => {}, off: () => {} };
  const [{ useSettingsStore }, { useCommunityStore }, { useVoiceStore }] = await Promise.all([
    import("../settingsStore"),
    import("../communityStore"),
    import("../voiceStore"),
  ]);
  return { settings: useSettingsStore, community: useCommunityStore, voice: useVoiceStore };
}

const chaves = () => Object.keys(localStorage).sort();

beforeEach(() => localStorage.clear());
afterEach(() => {
  delete (window as unknown as { electron?: unknown }).electron;
});

describe("stores reais — uma conta por documento", () => {
  it("ativa a colaboração só enquanto assiste e preserva a escolha de cada conta", async () => {
    // Perfil da versão anterior, sem a preferência de vídeo.
    localStorage.setItem("comunidade-p2p:settings@padrao", JSON.stringify({ state: { notificationsEnabled: false }, version: 1 }));
    const a = await abrirDocumento("padrao");
    expect(a.settings.getState()).toMatchObject({ notificationsEnabled: false, redeDeVideo: { colaborar: "assistindo" } });
    a.settings.getState().ajustarRedeDeVideo({ colaborar: "nunca" });
    const b = await abrirDocumento("0123456789abcdef");
    expect(b.settings.getState().redeDeVideo.colaborar).toBe("assistindo");
    b.settings.getState().ajustarRedeDeVideo({ colaborar: "chamada", repasse: 2 });
    expect((await abrirDocumento("padrao")).settings.getState().redeDeVideo.colaborar).toBe("nunca");
    expect((await abrirDocumento("0123456789abcdef")).settings.getState().redeDeVideo).toMatchObject({ colaborar: "chamada", repasse: 2 });
  });

  it("a conta B não vê o espelho de comunidades da A", async () => {
    const a = await abrirDocumento("padrao");
    a.community.setState({ joinedCommunityIds: ["c-da-ana"], activeCommunityId: "c-da-ana" });
    const b = await abrirDocumento("0123456789abcdef");
    expect(b.community.getState().joinedCommunityIds).toEqual([]);
    expect(b.community.getState().activeCommunityId).toBeNull();
    const deVolta = await abrirDocumento("padrao");
    expect(deVolta.community.getState().activeCommunityId).toBe("c-da-ana");
  });

  it("o nome de contato e as notificações não vazam; microfone e PTT atravessam a troca", async () => {
    const a = await abrirDocumento("padrao");
    a.settings.setState({
      microphoneId: "mic-usb",
      pttAtivo: true,
      fecharNaBandeja: true,
      dmNomeDoContato: { "conv-1": "Carlos" },
      notificationsEnabled: false,
    });
    const b = await abrirDocumento("0123456789abcdef");
    const s = b.settings.getState();
    expect(s.dmNomeDoContato).toEqual({});
    expect(s.notificationsEnabled).toBe(true);
    expect(s.microphoneId).toBe("mic-usb");
    expect(s.pttAtivo).toBe(true);
    expect(s.fecharNaBandeja).toBe(true);
  });

  it("o volume e o mudo são deste computador e o reverb é da conta", async () => {
    const a = await abrirDocumento("padrao");
    a.voice.setState({ selfMuted: true, musicaVolume: 40 });
    a.voice.getState().ajustarReverb({ ligado: true, alvo: "ambas" });
    expect(chaves()).toContain("comunidade-p2p:voice");
    expect(chaves()).toContain("comunidade-p2p:voice@padrao");
    const b = await abrirDocumento("0123456789abcdef");
    expect(b.voice.getState()).toMatchObject({ selfMuted: true, musicaVolume: 40, reverb: { ligado: false } });
    expect((await abrirDocumento("padrao")).voice.getState().reverb).toMatchObject({ ligado: true, alvo: "ambas" });
  });

  it("sem ponte (navegador, harness) o documento é da `padrao`", async () => {
    const a = await abrirDocumento(null);
    a.settings.setState({ dmNomeDoContato: { "conv-1": "Carlos" } });
    expect(chaves()).toContain("comunidade-p2p:settings@padrao");
  });
});

describe("migração do formato de antes da emenda", () => {
  const legado = {
    state: { microphoneId: "mic-legado", dmNomeDoContato: { "conv-9": "Zé" }, notificationsEnabled: false },
    version: 1,
  };

  it("a `padrao` herda o legado inteiro, e a chave antiga fica só com o que é da máquina", async () => {
    localStorage.setItem("comunidade-p2p:settings", JSON.stringify(legado));
    const a = await abrirDocumento("padrao");
    expect(a.settings.getState().dmNomeDoContato).toEqual({ "conv-9": "Zé" });
    expect(a.settings.getState().microphoneId).toBe("mic-legado");
    const maquina = JSON.parse(localStorage.getItem("comunidade-p2p:settings")!) as { state: Record<string, unknown> };
    expect(maquina.state.dmNomeDoContato).toBeUndefined();
    expect(maquina.state.microphoneId).toBe("mic-legado");
    const daConta = JSON.parse(localStorage.getItem("comunidade-p2p:settings@padrao")!) as { state: Record<string, unknown> };
    expect(daConta.state.dmNomeDoContato).toEqual({ "conv-9": "Zé" });
  });

  it("outra conta nunca herda o legado, e não o apaga", async () => {
    localStorage.setItem("comunidade-p2p:settings", JSON.stringify(legado));
    const b = await abrirDocumento("0123456789abcdef");
    expect(b.settings.getState().dmNomeDoContato).toEqual({});
    expect(b.settings.getState().microphoneId).toBe("mic-legado");
    const a = await abrirDocumento("padrao");
    expect(a.settings.getState().dmNomeDoContato).toEqual({ "conv-9": "Zé" });
  });

  it("store sem campo da máquina: o legado migra e a chave sem sufixo some", async () => {
    localStorage.setItem(
      "comunidade-p2p:communities",
      JSON.stringify({ state: { joinedCommunityIds: ["c-1"], activeCommunityId: "c-1" }, version: 1 }),
    );
    const a = await abrirDocumento("padrao");
    expect(a.community.getState().activeCommunityId).toBe("c-1");
    expect(localStorage.getItem("comunidade-p2p:communities")).toBeNull();
    expect(localStorage.getItem("comunidade-p2p:communities@padrao")).not.toBeNull();
  });
});

describe("armazenamentoPorConta — direto", () => {
  it("removeItem apaga só a parte da conta", () => {
    const st = armazenamentoPorConta<{ a: number; b: number }>({ globais: ["a"], conta: () => "x" });
    st.setItem("comunidade-p2p:t", { state: { a: 1, b: 2 }, version: 1 });
    st.removeItem("comunidade-p2p:t");
    expect(localStorage.getItem("comunidade-p2p:t@x")).toBeNull();
    expect(JSON.parse(localStorage.getItem("comunidade-p2p:t")!)).toEqual({ state: { a: 1 }, version: 1 });
  });

  it("valor ilegível é tratado como ausente", () => {
    localStorage.setItem("comunidade-p2p:t@x", "{ não é json");
    const st = armazenamentoPorConta<{ a: number }>({ globais: [], conta: () => "x" });
    expect(st.getItem("comunidade-p2p:t")).toBeNull();
  });
});

describe("esquecer e podar", () => {
  beforeEach(() => {
    for (const k of ["comunidade-p2p:settings", "comunidade-p2p:pending-invite", "outra-coisa@aaaa"]) localStorage.setItem(k, "{}");
    for (const conta of ["padrao", "aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"]) {
      localStorage.setItem(`comunidade-p2p:settings@${conta}`, "{}");
      localStorage.setItem(`comunidade-p2p:communities@${conta}`, "{}");
    }
  });

  it("esquecerConta tira só as chaves daquela conta", () => {
    esquecerConta("aaaaaaaaaaaaaaaa");
    expect(chaves()).toEqual([
      "comunidade-p2p:communities@bbbbbbbbbbbbbbbb",
      "comunidade-p2p:communities@padrao",
      "comunidade-p2p:pending-invite",
      "comunidade-p2p:settings",
      "comunidade-p2p:settings@bbbbbbbbbbbbbbbb",
      "comunidade-p2p:settings@padrao",
      "outra-coisa@aaaa",
    ]);
  });

  it("podarContasAusentes tira as órfãs; com lista vazia, nada", () => {
    expect(podarContasAusentes([])).toBe(0);
    expect(podarContasAusentes(["padrao", "bbbbbbbbbbbbbbbb"])).toBe(2);
    expect(chaves().filter((k) => k.includes("aaaaaaaaaaaaaaaa"))).toEqual([]);
    expect(chaves()).toContain("comunidade-p2p:settings");
    expect(chaves()).toContain("outra-coisa@aaaa");
  });
});

describe("herança da conta nova e preferências da máquina", () => {
  it("guarda, lê e esquece", () => {
    expect(lerHerancaDaContaNova()).toBeNull();
    guardarHerancaDaContaNova({ stunDeTerceiro: false });
    expect(lerHerancaDaContaNova()).toEqual({ stunDeTerceiro: false });
    guardarHerancaDaContaNova({ stunDeTerceiro: true, ajudaNasChamadas: "nunca" });
    expect(lerHerancaDaContaNova()).toEqual({ stunDeTerceiro: true, ajudaNasChamadas: "nunca" });
    esquecerHerancaDaContaNova();
    expect(lerHerancaDaContaNova()).toBeNull();
  });

  it("uma ajuda que este app não conhece não é herdada", () => {
    localStorage.setItem("comunidade-p2p:heranca-da-conta-nova", JSON.stringify({ stunDeTerceiro: true, ajudaNasChamadas: "talvez" }));
    expect(lerHerancaDaContaNova()).toEqual({ stunDeTerceiro: true });
  });

  it("preferenciasDaMaquinaGuardadas olha a chave da máquina", () => {
    expect(preferenciasDaMaquinaGuardadas()).toBe(false);
    localStorage.setItem("comunidade-p2p:settings", "{}");
    expect(preferenciasDaMaquinaGuardadas()).toBe(true);
  });
});
