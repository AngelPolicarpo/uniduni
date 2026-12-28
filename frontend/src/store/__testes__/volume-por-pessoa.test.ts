/** O volume de cada pessoa na chamada (§9 2.3): é deste computador, fica guardado, e é de cada comunidade. */
import { beforeEach, expect, it } from "vitest";

import { portaDePreferencias } from "../../testes/portaDePreferencias";
import { reenviarPreferencias, useSettingsStore, volumeDaPessoa } from "../settingsStore";

const BIA = "BB".repeat(32);
const inicial = useSettingsStore.getState();
const volume = (comunidade: string | null, quem = BIA): number => volumeDaPessoa(useSettingsStore.getState(), comunidade, quem);

beforeEach(() => useSettingsStore.setState(inicial, true));

it("quem nunca foi mexido está no volume inteiro", () => {
  expect([volume("c1"), volume(null)]).toEqual([100, 100]);
});

it("vale na hora, na comunidade em que se mexeu, e vai para o núcleo guardar", () => {
  const porta = portaDePreferencias();
  useSettingsStore.getState().configurarEscrita(porta);
  useSettingsStore.getState().setVolumeDaPessoa("c1", BIA, 30);
  useSettingsStore.getState().setVolumeDaPessoa("c1", "aa".repeat(32), 0);
  expect([volume("c1"), volume("c1", BIA.toLowerCase()), volume("c1", "AA".repeat(32)), volume("c2")]).toEqual([30, 30, 0, 100]);
  expect(porta.setParticipantVolume.mock.calls).toEqual([["c1", BIA.toLowerCase(), 30], ["c1", "aa".repeat(32), 0]]);
});

it("ao abrir o aplicativo, o que o núcleo guardou volta", () => {
  useSettingsStore.getState().aplicarRemoto({
    participantVolumes: [
      { communityId: "c1", identityKey: BIA, volume: 45 },
      { communityId: "c2", identityKey: BIA, volume: 80 },
    ],
  });
  expect([volume("c1"), volume("c2")]).toEqual([45, 80]);
});

it("com o núcleo fora, o que se repete quando ele volta é a última escolha, e nunca uma de antes", async () => {
  const falhas: Array<(e: Error) => void> = [];
  const foram: number[] = [];
  let fora = true;
  const porta = portaDePreferencias({
    setParticipantVolume: (_c, _q, v) => (fora ? new Promise((_r, falha) => falhas.push(falha)) : Promise.resolve(foram.push(v))),
  });
  useSettingsStore.getState().configurarEscrita(porta);
  for (const v of [90, 60]) useSettingsStore.getState().setVolumeDaPessoa("c1", BIA, v);
  // A falha da primeira chega depois da falha da segunda.
  falhas[1]!(new Error("reiniciou"));
  await Promise.resolve();
  falhas[0]!(new Error("reiniciou"));
  await Promise.resolve();
  fora = false;
  await reenviarPreferencias();
  await reenviarPreferencias();
  expect(foram).toEqual([60]);
});
