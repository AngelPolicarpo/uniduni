import { Button } from "../../components/ui/Button";
import { Slider } from "../../components/ui/Slider";
import { useHasChannelPermission } from "../../store/communityStore";
import { useSettingsStore, volumeDaPessoa } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";

export interface ProfileCallActionsProps {
  communityId: string;
  identityId: string;
  onClose: () => void;
}

/**
 * O que se faz com alguém da chamada: só aparece enquanto os dois estão nela (§8, 1.4). O volume é deste
 * computador, e fica guardado para as próximas; silenciar é para todos, e pede `voice_mute_others` (§15).
 * No meu cartão sobra fixar.
 */
export function ProfileCallActions({
  communityId,
  identityId,
  onClose,
}: ProfileCallActionsProps) {
  const isSelf = useVoiceStore((state) => state.localId === identityId);
  const alternarFixado = useVoiceStore((state) => state.alternarFixado);
  const fixado = useVoiceStore((state) => state.fixadoId === identityId);
  const volume = useSettingsStore((state) => volumeDaPessoa(state, communityId, identityId));
  const setVolume = useSettingsStore((state) => state.setVolumeDaPessoa);
  const participantMuted = useVoiceStore((state) =>
    Boolean(state.participants.find((p) => p.identityId === identityId)?.muted),
  );
  const setParticipantMuted = useVoiceStore(
    (state) => state.setParticipantMuted,
  );
  // §15: ação que a permissão não autoriza não aparece — nunca desabilitada.
  // §9 2.1 (emenda de 2026-12-11) — a da sala da chamada (`backend-v2.md` §9.6).
  const salaDaChamada = useVoiceStore((state) => state.channelId);
  const canMuteOthers = useHasChannelPermission(communityId, salaDaChamada, "voice_mute_others");

  return (
    <div className="flex flex-col gap-2 border-t border-border-subtle pt-3">
      {!isSelf && (
        <Slider
          label="Volume"
          value={volume}
          onChange={(value) => setVolume(communityId, identityId, value)}
          valueLabel={`${volume}%`}
        />
      )}

      {!isSelf && canMuteOthers && (
        <Button
          variant="secondary"
          size="sm"
          fullWidth
          onClick={() => setParticipantMuted(identityId, !participantMuted)}
        >
          {participantMuted
            ? "Reativar microfone nesta chamada"
            : "Silenciar nesta chamada"}
        </Button>
      )}

      {/*
        §9, 2.3.2 — o caminho de teclado para "fixar como principal". O gesto que a
        spec nomeia é o clique duplo no tile, e §19.4 exige o equivalente alcançável:
        clique duplo é só ponteiro. Aqui também é onde a ação fica **descobrível** —
        um gesto sem superfície nenhuma é um gesto que ninguém encontra.
      */}
      <Button
        variant="secondary"
        size="sm"
        fullWidth
        onClick={() => {
          alternarFixado(identityId);
          onClose();
        }}
      >
        {fixado ? "Desafixar" : "Fixar como principal"}
      </Button>
    </div>
  );
}
