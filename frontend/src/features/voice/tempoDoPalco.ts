import { useEffect, useState } from "react";
import type { FilaDaSala } from "../../store/voiceStore";

export const formatarTempo = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Só o núcleo troca o cantor. O relógio da tela apenas exibe o turno recebido. */
export function tempoDoPalco(vez: FilaDaSala["turn"], agora: number, duracao: number) {
  const restante = Math.max(0, vez?.pausedRemainingMs ?? ((vez?.endsAt ?? agora) - agora));
  const total = Math.max(1, vez?.durationMs ?? duracao * 1000);
  return { segundos: Math.ceil(restante / 1000), fracao: Math.min(1, restante / total) };
}

export function useTempoDoPalco(vez: FilaDaSala["turn"], duracao: number) {
  const [, atualizar] = useState(0);
  const fim = vez?.pausedRemainingMs === undefined ? vez?.endsAt : undefined;
  useEffect(() => {
    if (!fim) return;
    let timer: ReturnType<typeof setTimeout>;
    function marcar() {
      const falta = fim! - Date.now();
      if (falta <= 0) return;
      timer = setTimeout(() => {
        atualizar(n => n + 1);
        marcar();
      }, (falta % 1000 || 1000) + 5);
    }
    marcar();
    return () => clearTimeout(timer);
  }, [fim]);
  return tempoDoPalco(vez, Date.now(), duracao);
}
