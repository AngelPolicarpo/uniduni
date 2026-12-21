import { Headphones, Mic, Music, TriangleAlert, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/Button";
import { Select } from "../../components/ui/Select";
import { Slider } from "../../components/ui/Slider";
import { Toggle } from "../../components/ui/Toggle";
import { SettingsSection } from "./SettingsLayout";
import { escolhaValida, useDispositivos } from "../../live/dispositivos";
import { useTesteDeDispositivo } from "./useTesteDeDispositivo";
import { criarDetectorDeVoz } from "../../live/vad";
import { useSettingsStore } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";

/**
 * §10, 3.1 — medidor de nível ao vivo enquanto o microfone é testado. O nível é REAL:
 * RMS da trilha capturada (Épico 4), não um número inventado — um medidor falso não mede
 * nada e ainda convence a pessoa de que o microfone funciona quando não funciona.
 */
function LevelMeter({ stream, volume }: { stream: MediaStream | null; volume: number }) {
  const [nivel, setNivel] = useState(0);
  useEffect(() => {
    if (!stream) return;
    const detector = criarDetectorDeVoz(stream);
    if (!detector) return;
    const timer = window.setInterval(() => setNivel(detector.nivel()), 100);
    return () => {
      window.clearInterval(timer);
      detector.encerrar();
    };
  }, [stream]);

  // O ganho na chamada é volume / 100. O medidor mostra a porcentagem após esse ganho.
  const pct = stream ? Math.max(0, Math.min(100, Math.round(nivel * volume))) : 0;
  return (
    // `<meter>` nativo, e não `<div role="meter">`: a faixa e o valor saem dos atributos
    // do próprio elemento, então a leitura assistiva não depende de três `aria-*`
    // continuarem em dia com o `pct`.
    //
    // A objeção antiga era que `<meter>` não pinta os FILHOS — verdade, eles são fallback
    // para quem não suporta o elemento. Mas o preenchimento aqui não vem de filho nenhum:
    // vem do pseudo-elemento de agente de usuário, e o alvo é Chromium sozinho, porque o
    // produto é Electron. `::-webkit-meter-*` cobre 100% do v1, e os valores continuam
    // sendo os tokens da spec — o desenho é o mesmo pixel a pixel.
    //
    // A pintura vive em `index.css` (`.meter-nivel`): os pseudo-elementos do Chromium
    // trazem um `background-image` nativo que só o atalho `background` zera, e `bg-*` do
    // Tailwind emite `background-color` sozinho.
    <meter
      min={0}
      max={100}
      value={pct}
      aria-label="Nível de entrada do microfone"
      className="meter-nivel"
    />
  );
}

function AvisoDeTeste({ erro }: { erro: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div
      ref={ref}
      role="alert"
      className="flex scroll-m-4 items-start gap-2 rounded-lg border border-border-subtle bg-conn-degraded/15 p-3 text-meta text-text-primary"
    >
      <TriangleAlert size={16} className="shrink-0 text-conn-degraded" aria-hidden="true" />
      <span>{erro}</span>
    </div>
  );
}

function PreviaDeCamera({ stream }: { stream: MediaStream }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    video.scrollIntoView?.({ block: "nearest" });
    return () => { video.srcObject = null; };
  }, [stream]);

  return (
    // eslint-disable-next-line jsx-a11y/media-has-caption -- prévia ao vivo da câmera local
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      aria-label="Prévia da câmera escolhida"
      // Espelhada, como em qualquer prévia da própria imagem: quem se olha espera um espelho.
      className="aspect-video max-h-[42dvh] w-full scroll-m-4 scale-x-[-1] rounded-md bg-black object-contain"
    />
  );
}

/**
 * §10, 3.1 — aba de dispositivos: entrada, saída, voz/música (Épico 4) e
 * vídeo. As permissões são pedidas no gesto que precisa delas, não ao abrir a
 * tela — é o que destrava os nomes reais nas listas.
 */
export function AccountDevicesTab() {
  const settings = useSettingsStore();
  const dispositivos = useDispositivos();
  const microfone = useTesteDeDispositivo("microphone", dispositivos.recarregar);
  const camera = useTesteDeDispositivo("camera", dispositivos.recarregar);
  const micId = escolhaValida(settings.microphoneId, dispositivos.microfones);
  const cameraId = escolhaValida(settings.cameraId, dispositivos.cameras);
  const [capturandoTecla, setCapturandoTecla] = useState(false);

  // A captura da tecla do push-to-talk: enquanto ativa, a PRÓXIMA tecla vira o atalho
  // (Esc cancela). O ouvinte vive em useEffect — mutar textContent do botão fora do
  // React era briga perdida com a reconciliação.
  useEffect(() => {
    if (!capturandoTecla) return;
    const capturar = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setCapturandoTecla(false);
      if (e.key !== "Escape") useSettingsStore.getState().setPttTecla(e.key);
    };
    window.addEventListener("keydown", capturar, true);
    return () => window.removeEventListener("keydown", capturar, true);
  }, [capturandoTecla]);

  return (
<>
  <SettingsSection icon={Mic} title="Entrada">
    <Select
      label="Microfone"
      value={micId}
      options={dispositivos.microfones}
      onChange={(id) => {
        settings.setDevice("microphone", id);
        microfone.trocar(id);
      }}
      {...(!microfone.erro && dispositivos.semRotulos("microphone")
        ? { hint: "Use “Testar microfone” para autorizar o acesso e ver os nomes." }
        : {})}
    />
    <Slider
      label="Volume de entrada"
      value={settings.inputVolume}
      onChange={(value) => settings.setVolume("input", value)}
      valueLabel={`${settings.inputVolume}%`}
    />
    <div className="flex items-center gap-3">
      <Button variant="secondary" size="sm" onClick={() => microfone.alternar(micId)}>
        {microfone.stream ? "Parar teste" : microfone.ativo ? "Cancelar teste" : "Testar microfone"}
      </Button>
      <div className="min-w-0 flex-1">
        <LevelMeter stream={microfone.stream} volume={settings.inputVolume} />
      </div>
    </div>
    <span role="status" className={microfone.ativo && !microfone.stream ? "text-meta text-text-secondary" : "sr-only"}>
      {microfone.stream ? "Teste de microfone em andamento." : microfone.ativo ? "Aguardando acesso ao microfone…" : ""}
    </span>
    {microfone.erro && <AvisoDeTeste erro={microfone.erro} />}
  </SettingsSection>

  <SettingsSection icon={Headphones} title="Saída">
    <Select
      label="Saída de áudio"
      value={escolhaValida(settings.outputId, dispositivos.saidas)}
      options={dispositivos.saidas}
      onChange={(id) => settings.setDevice("output", id)}
    />
    <Slider
      label="Volume de saída"
      value={settings.outputVolume}
      onChange={(value) => settings.setVolume("output", value)}
      valueLabel={`${settings.outputVolume}%`}
    />
  </SettingsSection>

  {/* Épico 4 — voz, música e push-to-talk: preferências LOCAIS de captura.
      O teste usa o processamento selecionado ao iniciar a captura. */}
  <SettingsSection icon={Music} title="Voz e música">
    <Toggle
      checked={settings.processamentoVoz}
      onChange={(v) => settings.setProcessamentoVoz(v)}
      label="Processamento de voz (cancelamento de eco e ruído)"
      description="Deixa a conversa limpa, mas o AGC pode abafar a voz no meio da música. Quem canta com o Modo Música costuma desligar."
    />
    <Slider
      label="Sensibilidade da voz"
      value={settings.sensibilidadeVoz}
      onChange={(value) => settings.setSensibilidadeVoz(value)}
      valueLabel={`${settings.sensibilidadeVoz}%`}
    />
    <p className="text-meta text-text-tertiary">
      Quanto o microfone precisa ouvir para acender o anel de fala.
    </p>
    <Toggle
      checked={settings.pttAtivo}
      onChange={(v) => {
        settings.setPttAtivo(v);
        // PTT ligado começa mudo: o microfone só abre com a tecla pressionada.
        if (v) useVoiceStore.getState().aplicarPTT(false);
      }}
      label="Push-to-talk (aperte para falar)"
      description="Em vez de voz aberta, o microfone só fica ligado enquanto a tecla está pressionada."
    />
    {settings.pttAtivo && (
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setCapturandoTecla(true)}
        >
          {capturandoTecla ? "Aperte a tecla… (Esc cancela)" : "Trocar tecla"}
        </Button>
        <span className="text-body-emphasis text-text-primary">
          {settings.pttTecla}
        </span>
      </div>
    )}
  </SettingsSection>

  <SettingsSection icon={Video} title="Vídeo">
    <Select
      label="Câmera"
      value={cameraId}
      options={dispositivos.cameras}
      onChange={(id) => {
        settings.setDevice("camera", id);
        camera.trocar(id);
      }}
      {...(!camera.erro && dispositivos.semRotulos("camera")
        ? { hint: "Use “Testar câmera” para autorizar o acesso e ver os nomes." }
        : {})}
    />
    <div className="flex items-center gap-3">
      <Button variant="secondary" size="sm" onClick={() => camera.alternar(cameraId)}>
        {camera.stream ? "Parar prévia" : camera.ativo ? "Cancelar prévia" : "Testar câmera"}
      </Button>
      <span role="status" className={camera.ativo && !camera.stream ? "text-meta text-text-secondary" : "sr-only"}>
        {camera.stream ? "Prévia da câmera ativa." : camera.ativo ? "Aguardando acesso à câmera…" : ""}
      </span>
    </div>
    {camera.stream && <PreviaDeCamera stream={camera.stream} />}
    {camera.erro && <AvisoDeTeste erro={camera.erro} />}
  </SettingsSection>
</>
  );
}
