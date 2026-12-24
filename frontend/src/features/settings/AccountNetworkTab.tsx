import { useEffect } from "react";
import { TriangleAlert, Wifi } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { Toggle } from "../../components/ui/Toggle";
import { SettingsSection, SettingsStatus } from "./SettingsLayout";
import { useSettingsStore } from "../../store/settingsStore";
import { useJoinedCommunities } from "../../store/communityStore";
import {
  AVISO_INVISIVEL_NA_REDE,
  AVISO_SEM_DESCOBERTA_LOCAL,
  ROTULO_DA_CHAVE_DE_REDE,
  avisoDoStunDeTerceiro,
  leituraDoDiagnostico,
  textoAssinaturasInvalidas,
  textoDaConfigInvalida,
  textoDesmentidos,
} from "./avisosDeRede";

/**
 * §10, 3.1 → Rede. Seis blocos: o indicador de configuração não padrão (U-21), os valores de
 * configuração que o núcleo ajustou (`config.invalid`, §27.2), a integridade
 * de cada comunidade (U-22, L-18), a chave do
 * STUN de terceiro (§17.2, emenda de 2026-12-01), os limites declarados (U-26, U-27) e o
 * diagnóstico, que pergunta ao núcleo (`diag.run`) — até 2026-12-01 ele sorteava o número
 * de peers.
 */
export function AccountNetworkTab() {
  const settings = useSettingsStore();

  // "Medir de novo" pressupõe uma primeira medida: a aba mede ao abrir, uma vez por sessão.
  // Depois, o resultado fica até a pessoa pedir outro.
  // As contagens de integridade (U-22, L-18) mudam com o núcleo vivo: a aba relê ao abrir.
  useEffect(() => {
    const s = useSettingsStore.getState();
    void s.recarregarRede();
    if (s.natType === null && !s.diagnosticRunning) void s.runDiagnostic();
  }, []);
  const comunidades = useJoinedCommunities();
  const nomeDe = (id: string): string =>
    comunidades.find((c) => c.id === id)?.name ?? `Comunidade ${id.slice(0, 8)}`;

  const stun = settings.stunDeTerceiro;
  const { natType, connectedPeers, stunReachable } = settings;
  const leitura =
    natType === null || connectedPeers === null
      ? null
      : leituraDoDiagnostico({ natType, connectedPeers, stunReachable });
  const medindo = leitura === null && !settings.diagnosticFailed;

  return (
    <>
      {settings.redeForaDoPadrao.length > 0 && (
        <div
          role="status"
          className="mb-8 flex gap-3 rounded-md border border-feedback-warning/40 bg-feedback-warning/10 p-4"
        >
          <TriangleAlert
            size={20}
            strokeWidth={2}
            className="mt-0.5 shrink-0 text-feedback-warning"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-body-emphasis text-text-primary">
              Configuração de rede não padrão ativa
            </p>
            <p className="mt-1 text-meta text-text-secondary">
              Estes valores vieram do ambiente ou da linha de comando com que o app foi aberto, e não desta tela:
            </p>
            <ul className="mt-2 list-disc pl-5 text-meta text-text-secondary">
              {settings.redeForaDoPadrao.map((chave) => (
                <li key={chave}>{ROTULO_DA_CHAVE_DE_REDE[chave] ?? chave}</li>
              ))}
            </ul>
            <p className="mt-2 text-meta text-text-tertiary">
              Se não foi você quem configurou, alguém com acesso a este computador configurou.
            </p>
          </div>
        </div>
      )}

      {/*
        §27.2 (emenda de 2026-12-01, B82) — o aviso de 3.1 de `config.invalid`. Fica junto do
        indicador U-21 porque é a mesma pergunta — o que a configuração desta instalação fez —
        e só aparece quando há o que dizer.
      */}
      {settings.configInvalida.length > 0 && (
        <div
          role="status"
          className="mb-8 flex gap-3 rounded-md border border-feedback-warning/40 bg-feedback-warning/10 p-4"
        >
          <TriangleAlert
            size={20}
            strokeWidth={2}
            className="mt-0.5 shrink-0 text-feedback-warning"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-body-emphasis text-text-primary">Configuração ajustada ao abrir o app</p>
            <p className="mt-1 text-meta text-text-secondary">
              Estes valores estavam fora do que o app aceita, e ele usou outro no lugar:
            </p>
            <ul className="mt-2 list-disc break-words pl-5 text-meta text-text-secondary">
              {settings.configInvalida.map((i) => (
                <li key={`${i.source}:${i.key}`}>{textoDaConfigInvalida(i)}</li>
              ))}
            </ul>
            <p className="mt-2 text-meta text-text-tertiary">
              A configuração é lida só quando o app abre: corrija ou apague o valor e reabra o app para este aviso sumir.
            </p>
          </div>
        </div>
      )}

      {/*
        U-22 (§25.6) e L-18 (§24.5) — só aparece quando há o que dizer, e diz por comunidade.
        Fica logo abaixo do indicador U-21 porque é da mesma família: o que a pessoa não veria
        de outro jeito e que a arquitetura só consegue denunciar, não impedir.
      */}
      {settings.integridade.length > 0 && (
        <SettingsSection title="Integridade das comunidades">
          {settings.integridade.map((i) => (
            <div
              key={i.communityId}
              className="flex gap-3 rounded-md border border-feedback-danger/40 bg-feedback-danger/10 p-4"
            >
              <TriangleAlert
                size={20}
                strokeWidth={2}
                className="mt-0.5 shrink-0 text-feedback-danger"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="truncate text-body-emphasis text-text-primary">{nomeDe(i.communityId)}</p>
                {i.ackMismatch > 0 && (
                  <p className="mt-1 text-meta text-text-secondary">{textoDesmentidos(i.ackMismatch)}</p>
                )}
                {i.badSignature + i.badHostSignature > 0 && (
                  <p className="mt-1 text-meta text-text-secondary">
                    {textoAssinaturasInvalidas(i.badSignature + i.badHostSignature)}
                  </p>
                )}
              </div>
            </div>
          ))}
        </SettingsSection>
      )}

      <SettingsSection title="Diagnóstico" description="Como esta rede afeta suas chamadas agora.">
        <SettingsStatus
          icon={
            medindo ? (
              <Skeleton className="size-6 rounded-full" />
            ) : leitura?.bom ? (
              <Wifi size={24} strokeWidth={2} className="text-conn-ok" />
            ) : (
              <TriangleAlert size={24} strokeWidth={2} className="text-conn-degraded" />
            )
          }
          title={medindo ? <Skeleton className="my-0.5 h-4 w-1/2" /> : (leitura?.titulo ?? "Não foi possível medir")}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void settings.runDiagnostic()}
              loading={settings.diagnosticRunning}
            >
              Medir de novo
            </Button>
          }
        >
          {medindo ? (
            <>
              <span className="sr-only">Medindo a conexão</span>
              <Skeleton className="mt-1 h-3 w-3/4" />
              <Skeleton className="mt-2 h-3 w-2/5" />
            </>
          ) : (
            <>
              <p>{leitura?.efeito ?? "O Uniduni não respondeu. Tente de novo em instantes."}</p>
              {leitura?.detalhe != null && (
                <p className="mt-1 tabular-nums text-text-tertiary">{leitura.detalhe}</p>
              )}
            </>
          )}
        </SettingsStatus>
        {leitura !== null && settings.diagnosticFailed && (
          <p role="alert" className="text-meta text-feedback-danger">
            Não foi possível medir agora, e este resultado é o anterior. Tente de novo em instantes.
          </p>
        )}
      </SettingsSection>

      {stun !== null && (
        <SettingsSection title="Ajuda para conectar chamadas">
          <Toggle
            checked={stun.enabled}
            onChange={settings.setStunDeTerceiro}
            disabled={stun.source === "env"}
            label="Usar um servidor público quando quem hospeda não responder"
          />
          <p className="text-meta text-text-tertiary">{avisoDoStunDeTerceiro(stun)}</p>
        </SettingsSection>
      )}

      {/* U-26 e U-27 (o segundo é uma das duas superfícies que §25.8 L-20 nomeia). */}
      <SettingsSection title="Limites da rede">
        <p className="text-meta text-text-tertiary">{AVISO_SEM_DESCOBERTA_LOCAL}</p>
        <p className="text-meta text-text-tertiary">{AVISO_INVISIVEL_NA_REDE}</p>
      </SettingsSection>
    </>
  );
}
