import { useEffect, useId, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Tooltip } from "../../components/ui/Tooltip";
import { SettingsRow, SettingsSection } from "./SettingsLayout";
import { linkDeConvite } from "../../mocks/dataset";
import { copiarTexto } from "../../lib/copiar";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { dicaSemHost, motivoDaRecusa } from "../../live/recusas";
import { useHostStatus } from "../../store/connectionStore";
import { sincronizarConvites } from "../../live/sincronizacao";
import { useFindMember, useInvites, rotuloDoMembro } from "../../store/communityStore";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";
import type { Community, Invite, Member } from "../../domain/types";
import { CriarConviteModal } from "./CriarConviteModal";
import { TEXTO_U04, TEXTO_U05, textoDaExpiracao, textoDosUsos } from "./textosDoConvite";

function nomeDeQuemCriou(m: Member | undefined): string {
  return m ? rotuloDoMembro(m) : "Alguém";
}

/**
 * Convites da comunidade (§10, 3.1b) — a única porta de entrada; não existe
 * diretório público.
 */
export function CommunityInvitesSection({ community }: { community: Community }) {
  const hostStatus = useHostStatus(community);
  const semHost = hostStatus !== "online";
  const findMember = useFindMember();
  // §15.6 entrega na ordem do log; na tela, o que acabou de ser criado vem primeiro.
  const invites = useInvites(community.id).toReversed();
  const showToast = useToastStore((state) => state.showToast);

  const [creatingInvite, setCreatingInvite] = useState(false);
  const idDoBotao = useId();
  const [revogando, setRevogando] = useState<string | null>(null);
  const revogandoRef = useRef<string | null>(null);
  // A linha que some confirma a quem vê; um toast cobria o "Revogar" das linhas de baixo.
  const [anuncio, setAnuncio] = useState("");

  // "Convidar pessoas" no rail abre já no formulário. Num efeito, e não no estado inicial: nascendo
  // junto com a janela de Configurações, o diálogo abria atrás dela, inerte.
  useEffect(() => {
    if (!useUiStore.getState().conviteAoAbrir) return;
    useUiStore.setState({ conviteAoAbrir: false });
    setCreatingInvite(true);
  }, []);

  // Ao fechar, a seção entra na vista e o foco vai para o botão logo acima do convite novo.
  useEffect(() => {
    if (!creatingInvite) return;
    return () => {
      const botao = document.getElementById(idDoBotao);
      botao?.closest("section")?.scrollIntoView?.({ block: "nearest" });
      botao?.focus({ preventScroll: true });
    };
  }, [creatingInvite, idDoBotao]);

  /**
   * §15.4 `invite.revoke` — a chave pública é o identificador estável da linha, e §15.6 a
   * entrega para **todo** convite (só o código é restrito, por U-04). Revogar é a ação que
   * continua valendo sem o código, e é por isso que ela não pode depender dele.
   *
   * A busca em `api.invites` que existia aqui procurava o alvo comparando o código com a
   * chave pública, porque o adaptador punha uma no campo da outra. Sem essa confusão, a
   * linha já traz o que o comando pede.
   */
  async function revogarConvite(invite: Invite) {
    if (semHost || revogandoRef.current !== null) return;
    revogandoRef.current = invite.invitePublicKey;
    setRevogando(invite.invitePublicKey);
    try {
      await api.inviteRevoke({
        communityId: community.id,
        invitePublicKey: invite.invitePublicKey,
      });
      await sincronizarConvites(community.id);
      setAnuncio(`Convite ${nome(invite)} revogado`);
    } catch (e) {
      showToast(motivoDaRecusa(codigoDoErro(e)), "error");
    } finally {
      revogandoRef.current = null;
      setRevogando(null);
    }
  }

  const resumo = (invite: Invite) => [
    nomeDeQuemCriou(findMember(community.id, invite.createdById)),
    textoDosUsos(invite),
    textoDaExpiracao(invite.expiresAt),
  ];
  /** Como o leitor de tela distingue um convite do outro, com ou sem o código (U-04). */
  const nome = (invite: Invite) => invite.code ?? `de ${resumo(invite).join(", ")}`;

  return (
    <>
      {/*
        As duas frases de apoio vão juntas na `description`. Separadas — uma no
        slot da seção, a outra como primeiro filho — elas saíam com a mesma
        forma (12px, `tertiary`) em dois níveis diferentes de espaçamento, e o
        topo da seção lia como três linhas soltas de tamanhos parecidos.
      */}
      <SettingsSection
        title="Convites"
        description={`Só entra quem recebe um convite: a comunidade não aparece em nenhuma lista pública. ${TEXTO_U05}`}
      >
        <p role="status" className="sr-only">
          {anuncio}
        </p>
        {semHost && (
          <p className="text-meta text-text-secondary">A lista de convites {dicaSemHost(hostStatus)}.</p>
        )}
        <Button
          id={idDoBotao}
          variant="secondary"
          size="sm"
          className="self-start"
          disabled={semHost}
          onClick={() => setCreatingInvite(true)}
        >
          Criar novo convite
        </Button>

        {invites.length === 0 && (
          <p className="text-body text-text-tertiary">
            Nenhum convite ativo. Crie um para alguém entrar.
          </p>
        )}

        {invites.map((invite) => (
          <SettingsRow
            key={invite.invitePublicKey}
            action={
              <span className="flex shrink-0 gap-1">
                {/*
                  U-04 — sem código nesta instalação não há link para copiar, e a ação fica
                  **indisponível**. Antes ela aparecia sempre e copiava
                  `p2p.app/invite/<64 hex da chave pública>`: um link que não resgata nada.
                */}
                {invite.code !== undefined && (
                  <Tooltip label="Copiar link" side="top">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Copiar link do convite ${invite.code}`}
                      onClick={() => {
                        const codigo = invite.code;
                        if (codigo === undefined) return;
                        void copiarTexto(linkDeConvite(codigo)).then((ok) =>
                          showToast(
                            ok ? "Link copiado" : "Não foi possível copiar o link",
                            ok ? "success" : "error",
                          ),
                        );
                      }}
                    >
                      <Copy size={16} strokeWidth={2} aria-hidden="true" />
                    </Button>
                  </Tooltip>
                )}
                {/* Revogar é destrutivo mas reversível na prática:
                    basta criar outro convite (§15). Continua disponível sem o código —
                    a chave pública é o identificador, e é ela que `invite.revoke` pede. */}
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Revogar convite ${nome(invite)}`}
                  loading={revogando === invite.invitePublicKey}
                  disabled={semHost || (revogando !== null && revogando !== invite.invitePublicKey)}
                  onClick={() => void revogarConvite(invite)}
                >
                  Revogar
                </Button>
              </span>
            }
          >
            {invite.code !== undefined ? (
              <span className="block truncate font-mono text-body text-text-primary">
                {invite.code}
              </span>
            ) : (
              <span className="block truncate text-body text-text-tertiary">
                Código não disponível neste computador
              </span>
            )}
            <span className="block truncate text-meta text-text-tertiary">{resumo(invite).join(" · ")}</span>
          </SettingsRow>
        ))}

        {/* U-04 — o texto é obrigatório, e explica a linha acima em vez de só constatá-la. */}
        {invites.some((i) => i.code === undefined) && (
          <p className="text-meta text-text-tertiary">{TEXTO_U04}</p>
        )}
      </SettingsSection>

      {creatingInvite && (
        <CriarConviteModal community={community} onClose={() => setCreatingInvite(false)} />
      )}
    </>
  );
}
