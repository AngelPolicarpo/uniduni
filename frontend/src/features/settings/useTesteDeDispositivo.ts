import { useEffect, useState } from "react";
import { motivoDoErroDeCamera } from "../../live/camera";
import { motivoDoErroDeMicrofone } from "../../live/voz";
import { useSettingsStore } from "../../store/settingsStore";

type Tipo = "microphone" | "camera";

function restricoes(tipo: Tipo, id: string): MediaStreamConstraints {
  const dispositivo = id === "default" ? {} : { deviceId: { exact: id } };
  if (tipo === "camera") return { video: dispositivo };
  const proc = useSettingsStore.getState().processamentoVoz;
  return {
    audio: {
      ...dispositivo,
      echoCancellation: proc,
      noiseSuppression: proc,
      autoGainControl: proc,
    },
  };
}

/** Uma captura por teste. A permissão pode chegar depois de trocar de dispositivo ou sair. */
export function useTesteDeDispositivo(tipo: Tipo, recarregar: () => Promise<void>) {
  const [pedido, setPedido] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  function selecionar(id: string | null) {
    setErro(null);
    setStream(null);
    setPedido(id);
  }

  useEffect(() => {
    if (pedido === null) return;
    let cancelado = false;
    let trilhas: MediaStreamTrack[] = [];

    function falhar(mensagem: string) {
      if (cancelado) return;
      setPedido(null);
      setStream(null);
      setErro(mensagem);
    }

    function desconectado() {
      falhar(tipo === "camera" ? "A câmera foi desconectada." : "O microfone foi desconectado.");
    }

    async function abrir(id: string) {
      if (!navigator.mediaDevices?.getUserMedia) {
        falhar("Esta janela não tem acesso a dispositivos de mídia.");
        return;
      }
      try {
        const captura = await navigator.mediaDevices.getUserMedia(restricoes(tipo, id));
        trilhas = captura.getTracks();
        if (cancelado) {
          for (const trilha of trilhas) trilha.stop();
          return;
        }
        if (!trilhas.some((trilha) => trilha.readyState === "live")) {
          desconectado();
          return;
        }
        for (const trilha of trilhas) trilha.addEventListener("ended", desconectado);
        setStream(captura);
        void recarregar();
      } catch (e) {
        const motivo = tipo === "camera" ? motivoDoErroDeCamera(e) : motivoDoErroDeMicrofone(e);
        const nome = (e as { name?: string } | null)?.name;
        if (nome === "NotAllowedError" || nome === "SecurityError") {
          falhar(motivo + " Libere o acesso nas configurações de privacidade e tente novamente.");
        } else if (nome === "NotReadableError" || nome === "AbortError") {
          falhar(motivo + " Feche o outro aplicativo ou escolha outro dispositivo.");
        } else {
          falhar(motivo + " Confira a conexão e tente novamente.");
        }
      }
    }

    void abrir(pedido);
    return () => {
      cancelado = true;
      for (const trilha of trilhas) {
        trilha.removeEventListener("ended", desconectado);
        trilha.stop();
      }
    };
  }, [pedido, tipo, recarregar]);

  return {
    stream,
    erro,
    ativo: pedido !== null,
    alternar: (id: string) => selecionar(pedido === null ? id : null),
    trocar: (id: string) => selecionar(pedido === null ? null : id),
  };
}
