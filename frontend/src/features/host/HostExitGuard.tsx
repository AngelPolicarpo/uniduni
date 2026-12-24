import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CloudUpload, Users, Volume2 } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { cancelarSaida, confirmarSaida, ouvirPedidoDeSaida } from "../../ipc/bridge";
import { medirImpactoAgora, useImpactoDoNucleo, type HostedImpact } from "./hostExit";

/**
 * U-06 — quem atende o pedido de saída do main, e mora **na raiz**, fora do
 * `Sincronizador`.
 *
 * O main segura o PRIMEIRO fechamento da janela e pergunta aqui qual é o impacto; sem
 * resposta ele solta por prazo, e o prazo é de 10 s. Enquanto isto vivia dentro do
 * `AppShell`, toda tela anterior ao shell — onboarding, identidade, restauração — ficava
 * sem ninguém do outro lado. Mover para dentro do `Sincronizador` não bastava: ele **não
 * renderiza os filhos** em `inicial`, `conectando`, `falhou` e `sem-shell`, então fechar a
 * janela durante a conexão continuava custando os dez segundos inteiros. Por isso a
 * montagem é irmã do `Sincronizador`, não filha (§92).
 *
 * **A decisão é tomada sobre uma leitura feita agora.** Antes ela vinha do último render
 * de um hook que começava com o mapa vazio: fechar o app no boot, com a comunidade cheia,
 * auto-confirmava a saída sem perguntar nada ao núcleo. Agora o pedido dispara
 * `host.exitImpact` e espera por ele, com prazo — e o que falha em ser medido abre o
 * diálogo em vez de virar "não há impacto".
 */
export function HostExitListener() {
  const ler = useImpactoDoNucleo((s) => s.ler);
  const [impacto, setImpacto] = useState<HostedImpact[] | null>(null);
  /** A medição não voltou a tempo: o diálogo diz isso em vez de afirmar zero. */
  const [semMedicao, setSemMedicao] = useState(false);

  const medir = useCallback(() => medirImpactoAgora(ler), [ler]);

  useEffect(
    () =>
      ouvirPedidoDeSaida(() => {
        useImpactoDoNucleo.setState({ conferindoSaida: true });
        void medir().then(({ impacto: agora, medido }) => {
          // Impacto vazio E medido = ninguém cai por este fechamento, e não há o que
          // perguntar. Vazio por não ter sido medido é outra coisa, e `montarImpacto`
          // já não produz lista vazia nesse caso.
          if (agora.length === 0 && medido) {
            useImpactoDoNucleo.setState({ conferindoSaida: false });
            void confirmarSaida();
            return;
          }
          setSemMedicao(!medido);
          setImpacto(agora);
        });
      }),
    [medir],
  );

  // O prazo de 10 s do main existe para o silêncio do renderer, e o aviso na tela não é
  // silêncio: sem desarmá-lo aqui, a janela fechava sozinha na cara de quem ainda lia quantas
  // pessoas cairiam. Num efeito, e não no pedido, para só valer com o diálogo já desenhado.
  // Desistir de sair, depois disto, é só fechar o diálogo.
  useEffect(() => {
    if (impacto === null) return;
    void cancelarSaida();
    useImpactoDoNucleo.setState({ conferindoSaida: false });
  }, [impacto]);

  if (impacto === null) return null;

  return (
    <HostExitDialog
      impact={impacto}
      semMedicao={semMedicao}
      onClose={() => setImpacto(null)}
      onConfirm={() => {
        setImpacto(null);
        void confirmarSaida();
      }}
    />
  );
}

export interface HostExitDialogProps {
  impact: HostedImpact[];
  /** A leitura de `host.exitImpact` não voltou: o modal não afirma números que não tem. */
  semMedicao?: boolean;
  onClose: () => void;
  /**
   * Confirmar de verdade. Ausente no caminho do afinador de §19.1 (não há janela para
   * fechar); presente quando o main segurou o fechamento e espera resposta (U-06).
   */
  onConfirm?: () => void;
  /**
   * U-35 (emenda de 2026-12-08) — o verbo. Trocar de conta fecha a conta aberta do mesmo
   * jeito que fechar o app (§3.6 passo 1), e o modal é o mesmo; só o que ele diz muda.
   */
  acao?: "fechar" | "trocar";
}

/**
 * 3.5 Aviso de saída do host.
 *
 * O estado mais próprio deste produto: aqui o "servidor" é a janela que
 * alguém está prestes a fechar. A ação segura é a padrão e recebe o foco.
 *
 * **Limitação declarada (§10, 3.5):** num app web o navegador não deixa
 * customizar o diálogo de saída. O `beforeunload` abaixo só consegue pedir a
 * confirmação genérica do próprio navegador; este modal é a decisão de
 * produto, alcançável pelo afinador de §19.1 e pronta para a versão
 * empacotada (premissa 1), que consegue cumpri-la de verdade.
 */
export function HostExitDialog({ impact, semMedicao = false, onClose, onConfirm, acao = "fechar" }: HostExitDialogProps) {
  const sujeito = acao === "trocar" ? "Trocar de conta" : "Fechar o Uniduni";
  const totalOnline = impact.reduce((sum, item) => sum + item.online, 0);
  const totalEmChamada = impact.reduce((sum, item) => sum + item.inCall, 0);
  const totalPendente = impact.reduce((sum, item) => sum + (item.pendingReplication ?? 0), 0);
  const algoNaoMedido = impact.some((item) => item.pendingReplication === null);

  /*
    O título conta gente, e só conta o que existe. "Fechar o Uniduni desconecta 0
    pessoas" era o que saía quando o único impacto era uma chamada — um número
    zero usado como argumento para não fechar o app.

    E o terceiro caso é o de §18.7: ninguém online, ninguém em chamada, e ops que
    não foram para lugar nenhum. Fechar aqui não desconecta — perde.
  */
  const titulo =
    totalOnline > 0
      ? `${sujeito} desconecta ${totalOnline} ${totalOnline === 1 ? "pessoa" : "pessoas"}`
      : totalEmChamada > 0
        ? `${sujeito} encerra ${totalEmChamada === 1 ? "a chamada de voz" : "as chamadas de voz"}`
        : totalPendente > 0
          ? totalPendente === 1
            ? "1 mudança ainda está só neste computador"
            : `${totalPendente} mudanças ainda estão só neste computador`
          // §18.7: sem a leitura do núcleo não há como dizer que nada ficou para trás. O
          // título passa a ser a pergunta que de fato está sendo feita.
          : acao === "trocar"
            ? "Trocar de conta agora?"
            : "Fechar o Uniduni agora?";

  return (
    <Modal open onClose={onClose} title={titulo} size="lg">
      <div className="flex flex-col gap-4">
        <ul className="flex flex-col gap-2">
          {impact.map(({ community, online, inCall, pendingReplication }) => (
            <li
              key={community.id}
              className="flex items-center gap-3 rounded-md border border-border-default bg-surface-sidebar p-3"
            >
              <Avatar
                name={community.name}
                color={community.iconColor}
                emoji={community.iconEmoji}
                imageId={community.iconImageId}
                shape="squircle"
                size="md"
              />
              <div className="min-w-0">
                <p className="truncate text-body-emphasis text-text-primary">
                  {community.name}
                </p>
                {/*
                  Só o que é maior que zero aparece. A linha dizia "0 pessoas
                  online, 1 numa chamada de voz" — duas contagens que se
                  contradiziam na mesma frase.
                */}
                <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta text-text-secondary">
                  {online > 0 && (
                    <span className="flex items-center gap-1.5">
                      <Users
                        size={14}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="shrink-0 text-text-tertiary"
                      />
                      {online} {online === 1 ? "pessoa online" : "pessoas online"}
                    </span>
                  )}
                  {inCall > 0 && (
                    <span className="flex items-center gap-1.5 text-conn-degraded">
                      <Volume2
                        size={14}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="shrink-0"
                      />
                      {inCall} em chamada
                    </span>
                  )}
                  {/*
                    §18.7 passo 1 — o número que o modal devia mostrar desde sempre e não
                    mostrava: quantas ops ainda não chegaram a outro dispositivo. Não é o
                    atraso da projeção local (essa conta lia zero num host em dia consigo
                    mesmo e sozinho no swarm, que é o caso em que fechar perde tudo): é o
                    que falta para a barreira de PARES de §18.7 passo 2.
                  */}
                  {pendingReplication === null ? (
                    <span className="flex items-center gap-1.5 text-conn-degraded">
                      <CloudUpload
                        size={14}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="shrink-0"
                      />
                      não foi possível conferir o que falta enviar
                    </span>
                  ) : (
                    pendingReplication > 0 && (
                      <span className="flex items-center gap-1.5 text-conn-degraded">
                        <CloudUpload
                          size={14}
                          strokeWidth={2}
                          aria-hidden="true"
                          className="shrink-0"
                        />
                        {pendingReplication} {pendingReplication === 1 ? "mudança" : "mudanças"} só neste
                        computador
                      </span>
                    )
                  )}
                </p>
              </div>
            </li>
          ))}
        </ul>

        {/* Nota de honestidade fixa, no espírito do princípio 3. O tom lavado a
            15% é a gramática de aviso de §6 — a caixa cinza de antes não se
            distinguia do card de impacto logo acima. */}
        <div className="flex items-start gap-3 rounded-md border border-conn-degraded/30 bg-conn-degraded/10 p-3">
          <AlertTriangle
            size={18}
            strokeWidth={2}
            className="mt-0.5 shrink-0 text-conn-degraded"
            aria-hidden="true"
          />
          <div className="flex flex-col gap-1.5 text-meta text-text-secondary">
            {/*
              §18.7 — a leitura que não veio não vale zero. Sem ela, o modal não afirma que
              nada se perde: diz que não sabe, que é a única coisa verdadeira aqui.
            */}
            {(semMedicao || algoNaoMedido) && (
              <p>
                Não foi possível conferir se tudo já chegou a outro computador. Cancele e tente de
                novo em instantes, ou {acao === "trocar" ? "troque" : "feche"} assim mesmo.
              </p>
            )}
            {totalPendente > 0 && (
              <p>
                O que está só neste computador ainda está sendo enviado. Espere alguns segundos,
                ou as outras pessoas só recebem quando você{" "}
                {acao === "trocar" ? "voltar para esta conta" : "abrir o Uniduni de novo"}.
              </p>
            )}
            <p>
              {acao === "trocar" ? "Enquanto esta conta estiver fechada," : "Enquanto o Uniduni estiver fechado,"}{" "}
              ninguém envia novas mensagens{" "}
              {impact.length === 1 ? "nesta comunidade" : "nestas comunidades"}: as pessoas só leem o
              que já receberam.
            </p>
          </div>
        </div>

        {/*
          **"Avisar quem está online" saiu (U-06, §18.7).** O botão appendava uma mensagem
          assinada pelo host e desligava em seguida — quase certamente antes de ela
          replicar, então ninguém a receberia; e usava um tipo de "mensagem de sistema" que
          o modelo de domínio não tem. É o `F-43` que §18.7 diz ter fechado, e ele continuava
          aqui, no botão de largura inteira acima do par de decisão. O que fica no lugar é o
          que a delta pede: os números, incluindo o que ainda não replicou.
        */}
        <AcoesDoModal className="pt-2">
          {/* A ação segura é a padrão e leva o foco inicial (§10, 3.5); a
              destrutiva vai por último, como nos outros diálogos (§15). */}
          <Button autoFocus onClick={onClose}>
            Cancelar
          </Button>
          {/*
            Antes, "Cancelar" e "Fechar mesmo assim" chamavam o MESMO `onClose`: os dois
            fechavam o modal e nenhum fechava o app. Agora a ação destrutiva responde ao
            main, que é quem segura a janela.
          */}
          <Button variant="danger" onClick={onConfirm ?? onClose}>
            {acao === "trocar" ? "Trocar mesmo assim" : "Fechar mesmo assim"}
          </Button>
        </AcoesDoModal>
      </div>
    </Modal>
  );
}
