import type { MeshStatus, VoiceParticipant } from "../../domain/types";

/**
 * Como dizer a conexão com esta pessoa. A de quem sumiu sem se despedir ainda pode voltar: enquanto a
 * sala a espera, ela aparece como instável, e não como perdida.
 */
export function conexaoDe(p: Pick<VoiceParticipant, "connectionToMe" | "semSinal">): MeshStatus {
  return p.semSinal === true && p.connectionToMe !== "ok" ? "degraded" : p.connectionToMe;
}
