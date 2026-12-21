import { useEffect } from "react";
import { Activity, TriangleAlert } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { Toggle } from "../../components/ui/Toggle";
import { SettingsSection } from "./SettingsLayout";
import { NAT_LABEL, useSettingsStore } from "../../store/settingsStore";
import { useJoinedCommunities } from "../../store/communityStore";
import {
  AVISO_INVISIVEL_NA_REDE,
  AVISO_SEM_DESCOBERTA_LOCAL,
  ROTULO_DA_CHAVE_DE_REDE,
  avisoDoStunDeTerceiro,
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

  // "Executar diagnóstico novamente" pressupõe uma primeira medida: a aba mede ao abrir,
  // uma vez por sessão. Depois, o número fica até a pessoa pedir outro.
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
  const medido = settings.natType !== null && settings.connectedPeers !== null;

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

      <SettingsSection
        icon={Activity}
        title="Diagnóstico"
        description="Confira o tipo de conexão e quantos dispositivos estão conectados agora."
      >
        {settings.diagnosticRunning ? (
          <>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </>
        ) : medido ? (
          <>
            <div className="flex flex-wrap items-start gap-2 rounded-lg border border-border-subtle bg-surface-sidebar p-3">
              <span
                className={cn(
                  "mt-1.5 size-2 shrink-0 rounded-full",
                  settings.natType === "cgnat" ? "bg-conn-degraded" : "bg-conn-ok",
                )}
                aria-hidden="true"
              />
              <p className="text-body text-text-primary">{NAT_LABEL[settings.natType!]}</p>
              <p className="ml-auto text-body tabular-nums text-text-secondary">
                {settings.connectedPeers} {settings.connectedPeers === 1 ? "peer conectado" : "peers conectados"}
              </p>
            </div>
          </>
        ) : (
          <p className="text-body text-text-secondary">Ainda não medido.</p>
        )}

        <Button
          variant="secondary"
          size="sm"
          onClick={() => void settings.runDiagnostic()}
          loading={settings.diagnosticRunning}
          className="self-start"
        >
          {medido ? "Executar diagnóstico novamente" : "Executar diagnóstico"}
        </Button>
      </SettingsSection>

      {stun !== null && (
        <SettingsSection title="Descoberta de endereço em chamadas">
          <Toggle
            checked={stun.enabled}
            onChange={settings.setStunDeTerceiro}
            disabled={stun.source === "env"}
            label="Usar servidor público quando a comunidade não responder"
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
