// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import { SettingsLayout } from "../SettingsLayout";
import { useSettingsStore } from "../../../store/settingsStore";
import { AccountDevicesTab } from "../AccountDevicesTab";

const capturar = vi.fn<(opcoes: MediaStreamConstraints) => Promise<MediaStream>>();
const enumerar = vi.fn(async () => [
  { kind: "audioinput", deviceId: "usb", label: "Microfone USB" },
  { kind: "videoinput", deviceId: "frontal", label: "Frontal" },
]);

function captura() {
  const trilha = Object.assign(new EventTarget(), { readyState: "live", stop: vi.fn() });
  const stream = { getTracks: () => [trilha] } as unknown as MediaStream;
  return { stream, trilha };
}

beforeEach(() => {
  vi.stubGlobal("navigator", {
    mediaDevices: Object.assign(new EventTarget(), {
      enumerateDevices: enumerar,
      getUserMedia: capturar,
    }),
  });
  useSettingsStore.setState({ microphoneId: "usb", cameraId: "frontal", inputVolume: 80 });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  capturar.mockReset();
});

async function abrir() {
  const tela = render(<AccountDevicesTab />);
  await screen.findByRole("option", { name: "Microfone USB" });
  return tela;
}

function acionar(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

it("não captura ao abrir e testa uma única vez a entrada selecionada", async () => {
  const { stream, trilha } = captura();
  capturar.mockResolvedValue(stream);
  await abrir();
  expect(capturar).not.toHaveBeenCalled();
  const volume = screen.getByRole("slider", { name: "Volume de entrada" });
  expect((volume as HTMLInputElement).value).toBe("80");
  acionar("Testar microfone");
  await screen.findByRole("button", { name: "Parar teste" });
  expect(capturar).toHaveBeenCalledOnce();
  expect(capturar).toHaveBeenCalledWith({ audio: expect.objectContaining({ deviceId: { exact: "usb" } }) });
  expect(enumerar).toHaveBeenCalledTimes(2);
  acionar("Parar teste");
  expect(trilha.stop).toHaveBeenCalledOnce();
});

it.each(["cancelar", "sair"])("solta a captura concedida depois de %s", async (acao) => {
  const { stream, trilha } = captura();
  let autorizar!: (s: MediaStream) => void;
  capturar.mockReturnValue(new Promise((resolve) => { autorizar = resolve; }));
  const tela = await abrir();
  acionar("Testar microfone");
  if (acao === "cancelar") acionar("Cancelar teste");
  else tela.unmount();
  await act(async () => autorizar(stream));
  expect(trilha.stop).toHaveBeenCalledOnce();
  expect(enumerar).toHaveBeenCalledOnce();
  expect(screen.queryByText("Parar teste")).toBeNull();
});

it("fecha a câmera ao sair e não reutiliza a autorização como segunda captura", async () => {
  const { stream, trilha } = captura();
  capturar.mockResolvedValue(stream);
  const tela = await abrir();
  acionar("Testar câmera");
  const video = await screen.findByLabelText("Prévia da câmera escolhida");
  await waitFor(() => expect((video as HTMLVideoElement).srcObject).toBe(stream));
  expect(capturar).toHaveBeenCalledOnce();
  expect(capturar).toHaveBeenCalledWith({ video: { deviceId: { exact: "frontal" } } });
  tela.unmount();
  expect(trilha.stop).toHaveBeenCalledOnce();
});

it("descarta a resposta antiga quando o microfone muda durante a autorização", async () => {
  const antiga = captura();
  const atual = captura();
  let autorizar!: (s: MediaStream) => void;
  capturar.mockReturnValueOnce(new Promise((resolve) => { autorizar = resolve; }))
    .mockResolvedValueOnce(atual.stream);
  await abrir();
  acionar("Testar microfone");
  fireEvent.change(screen.getByRole("combobox", { name: "Microfone" }), { target: { value: "default" } });
  await screen.findByText("Parar teste");
  await act(async () => autorizar(antiga.stream));
  expect(antiga.trilha.stop).toHaveBeenCalledOnce();
  expect(atual.trilha.stop).not.toHaveBeenCalled();
  act(() => { atual.trilha.dispatchEvent(new Event("ended")); });
  expect(screen.getByRole("alert").textContent).toMatch(/desconectado/);
  expect(atual.trilha.stop).toHaveBeenCalledOnce();
  expect(screen.getByText("Testar microfone")).toBeTruthy();
});

it.each([
  ["Testar microfone", "NotAllowedError", "privacidade", "Parar teste"],
  ["Testar câmera", "NotReadableError", "outro aplicativo", "Parar prévia"],
])("explica a falha em %s e permite tentar de novo", async (botao, erro, mensagem, parar) => {
  capturar.mockRejectedValueOnce(new DOMException("", erro)).mockResolvedValueOnce(captura().stream);
  await abrir();
  acionar(botao);
  expect((await screen.findByRole("alert")).textContent).toContain(mensagem);
  acionar(botao);
  await waitFor(() => expect(screen.getByRole("button", { name: parar })).toBeTruthy());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(capturar).toHaveBeenCalledTimes(2);
});

it("o atalho abre Dispositivos na janela estreita e voltar interrompe o teste", async () => {
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: true }));
  const { stream, trilha } = captura();
  capturar.mockResolvedValue(stream);
  render(
    <SettingsLayout
      title="Configurações"
      items={[{ id: "account", label: "Minha conta" }, { id: "devices", label: "Dispositivos" }]}
      activeId="devices"
      onSelect={vi.fn()}
      onClose={vi.fn()}
    >
      <AccountDevicesTab />
    </SettingsLayout>,
  );
  await screen.findByRole("option", { name: "Microfone USB" });
  acionar("Testar microfone");
  await screen.findByText("Parar teste");
  acionar("Voltar para as seções");
  expect(trilha.stop).toHaveBeenCalledOnce();
  const aba = screen.getByRole("tab", { name: "Dispositivos" });
  expect(document.activeElement).toBe(aba);
  fireEvent.click(aba);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Voltar para as seções" }));
  await screen.findByRole("option", { name: "Microfone USB" });
  expect(screen.getByText("Testar microfone")).toBeTruthy();
  expect(capturar).toHaveBeenCalledOnce();
});
