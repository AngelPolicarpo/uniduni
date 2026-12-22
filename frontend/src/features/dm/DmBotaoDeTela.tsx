import { useState } from "react";
import { MonitorUp, MonitorX } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { iniciarTela, pararTela } from "../../live/dmVoz";
import { useDmCallStore } from "../../store/dmCallStore";
import { ShareSourceModal } from "../voice/ShareSourceModal";

/**
 * §31.15 — compartilhar a tela numa conversa direta.
 *
 * A escolha da fonte é a da comunidade (emenda de 2026-12-22). Aqui havia um menu de dois
 * itens que contava com "o seletor do sistema", e no Windows e no X11 ele não existe: ia a
 * primeira tela que o sistema listasse, e com dois monitores não havia como mostrar o outro,
 * nem uma janela só. O som continua opt-in e nasce desligado, e perfil de qualidade continua
 * não existindo: com um espectador, quem adapta é o `transport-cc` da própria conexão.
 *
 * É um componente à parte porque o seletor só faz sentido enquanto dá para transmitir: quem o
 * monta é `acoesDeVideo`, e a chamada que cai leva a escolha aberta com ela.
 */
export function DmBotaoDeTela() {
  const telaLigada = useDmCallStore((s) => s.telaLigada);
  const [escolhendo, setEscolhendo] = useState(false);

  return (
    <>
      <Button
        variant="icon"
        size="sm"
        onClick={() => (telaLigada ? void pararTela() : setEscolhendo(true))}
        aria-label={telaLigada ? "Parar de compartilhar a tela" : "Compartilhar a tela"}
        aria-pressed={telaLigada}
        className="shrink-0"
      >
        {telaLigada ? (
          <MonitorX size={16} strokeWidth={2} aria-hidden="true" />
        ) : (
          <MonitorUp size={16} strokeWidth={2} aria-hidden="true" />
        )}
      </Button>
      {escolhendo && (
        <ShareSourceModal
          comQualidade={false}
          onClose={() => setEscolhendo(false)}
          onSelect={({ kind, sourceId, audio }) => {
            setEscolhendo(false);
            void iniciarTela({ kind, sourceId, audio });
          }}
        />
      )}
    </>
  );
}
