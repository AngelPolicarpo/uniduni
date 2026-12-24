import { beforeEach, describe, expect, it } from "vitest";
import { useSettingsStore } from "../settingsStore";
import { useVoiceStore } from "../voiceStore";

const voz = () => useVoiceStore.getState();

beforeEach(() => {
  useSettingsStore.setState({ pttAtivo: false });
  useVoiceStore.setState({ selfMuted: false, selfDeafened: false, mudoAntesDeEnsurdecer: false, participants: [] });
});

describe("voltar a ouvir devolve o microfone como ele estava (§8, 1.1)", () => {
  it("quem falava volta a falar", () => {
    voz().toggleDeafen();
    expect(voz()).toMatchObject({ selfDeafened: true, selfMuted: true });
    voz().toggleDeafen();
    expect(voz()).toMatchObject({ selfDeafened: false, selfMuted: false });
  });

  it("quem já estava mudo continua mudo", () => {
    voz().toggleMute();
    voz().toggleDeafen();
    voz().toggleDeafen();
    expect(voz()).toMatchObject({ selfDeafened: false, selfMuted: true });
  });

  it("com \"segurar para falar\", o microfone só abre com a tecla", () => {
    useSettingsStore.setState({ pttAtivo: true });
    voz().aplicarPTT(true);
    voz().toggleDeafen();
    voz().toggleDeafen();
    expect(voz()).toMatchObject({ selfDeafened: false, selfMuted: true });
  });
});
