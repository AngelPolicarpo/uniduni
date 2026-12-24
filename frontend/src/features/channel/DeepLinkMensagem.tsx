import { useEffect } from "react";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { Spinner } from "../../components/ui/Spinner";
import { api } from "../../ipc/api";
import type { ResolvedMessageLink } from "../../ipc/dto";
import { useDeeplinks } from "../../live/deeplink";
import { irAteMensagem } from "../../live/irAteMensagem";
import { useSessao } from "../../live/sessao";
import { useCommunityStore } from "../../store/communityStore";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";

/**
 * §3.5 `m/<MSGREF>` — a superfície dos cinco desfechos de §15.6.
 *
 * O store de deep link já chamava `query.resolveMessageLink` e guardava o resultado; o que
 * não existia era **quem o desenhasse**. Sem este componente, um `uniduni://m/…`
 * resolvia no núcleo, escrevia num store que ninguém lia e não produzia efeito visível
 * nenhum — o mesmo defeito que a emenda de §3.5 já tinha corrigido para `u/<KEY64>`.
 *
 * É o único consumidor de link de mensagem. Havia um segundo, `MessageLinkResolver`, para a
 * rota interna `/m/:code` do `MemoryRouter` — que nada alcançava, e saiu com ela (B77). O
 * link que o produto copia é este, `uniduni://m/<MSGREF>`, com o MSGREF dado pelo
 * núcleo (`MessageDto.ref`).
 *
 * Os desfechos de falha nunca revelam conteúdo (§15.6): quem não é membro não fica sabendo
 * o nome do canal nem se a mensagem existe.
 */
export function DeepLinkMensagem() {
  const mensagem = useDeeplinks((s) => s.mensagem);
  const definirResultado = useDeeplinks((s) => s.definirResultado);
  const fechar = useDeeplinks((s) => s.fecharMensagem);
  // §15.6 é query do núcleo: sem sessão, a chamada é `E_NO_PORT` e o desfecho seria
  // `malformed`. O link espera o núcleo em vez de ser declarado inválido por ter chegado
  // antes dele.
  const comNucleo = useSessao((s) => s.estado === "pronto" || s.estado === "sem-identidade");
  const setActiveCommunity = useCommunityStore((s) => s.setActiveCommunity);
  const setActiveChannel = useCommunityStore((s) => s.setActiveChannel);
  const abrirComunidades = useUiStore((s) => s.abrirComunidades);
  const openJoinCommunity = useUiStore((s) => s.openJoinCommunity);
  const showToast = useToastStore((s) => s.showToast);

  const resultado = mensagem?.resultado ?? null;
  const refPendente = mensagem !== null && mensagem.resultado === null ? mensagem.ref : null;

  useEffect(() => {
    if (refPendente === null || !comNucleo) return;
    let vivo = true;
    void api
      .resolveMessageLink(refPendente)
      .catch<ResolvedMessageLink>(() => ({ status: "malformed" }))
      .then((r) => {
        if (vivo) definirResultado(refPendente, r);
      });
    return () => {
      vivo = false;
    };
  }, [refPendente, comNucleo, definirResultado]);

  useEffect(() => {
    if (resultado === null || resultado.status !== "ok") return;
    // §3.5 regra 3 continua valendo: navegar até a mensagem é posicionar, não agir. O aviso só
    // fecha com ela na tela: a de meses atrás pede as páginas do meio, e fechá-lo desiste.
    let vale = true;
    abrirComunidades();
    setActiveCommunity(resultado.communityId);
    setActiveChannel(resultado.communityId, resultado.channelId);
    void irAteMensagem(resultado, { ainda: () => vale, aoChegar: fechar });
    return () => {
      vale = false;
    };
  }, [resultado, abrirComunidades, setActiveCommunity, setActiveChannel, fechar]);

  // `not-synced`: a mensagem existe do outro lado e ainda não chegou aqui (§15.6). O canal
  // NÃO vem nesse desfecho — sem a projeção da op, ninguém sabe em qual ela cairia (emenda
  // de 2026-08-22) — então o que dá para fazer é abrir a comunidade e dizer o que houve.
  useEffect(() => {
    if (resultado === null || resultado.status !== "not-synced") return;
    abrirComunidades();
    setActiveCommunity(resultado.communityId);
    showToast("Esta mensagem ainda não chegou a este computador.", "warning");
    fechar();
  }, [resultado, abrirComunidades, setActiveCommunity, showToast, fechar]);

  if (mensagem === null) return null;

  // Resolvendo (o link já foi aceito e a resposta é ⏱ contra o núcleo) ou indo até a mensagem.
  if (resultado === null || resultado.status === "ok") {
    return (
      <Modal open onClose={fechar} title="Abrindo o link…" size="sm">
        <Spinner label="Abrindo o link" className="mx-auto size-6 text-accent-readable" />
      </Modal>
    );
  }

  if (resultado.status === "not-synced") return null;

  if (resultado.status === "deleted") {
    return (
      <Modal open onClose={fechar} title="Esta mensagem não está disponível" size="sm">
        <p className="text-body text-text-secondary">
          {/* `deleted` cobre a mensagem apagada (pelo autor ou pela moderação), a de canal
              excluído (§15.6, emenda de 2026-11-28) e a oculta por ban (emenda de 2026-12-02,
              B15): a frase não pode escolher um. A oculta volta se o ban for revogado, então o
              título não diz "não existe mais". */}
          A mensagem foi apagada ou ocultada pela moderação, ou o canal em que ela estava foi
          excluído.
        </p>
        <AcoesDoModal className="mt-6">
          <Button onClick={fechar}>Fechar</Button>
        </AcoesDoModal>
      </Modal>
    );
  }

  if (resultado.status === "malformed") {
    return (
      <Modal open onClose={fechar} title="Este link não é válido" size="sm">
        <p className="text-body text-text-secondary">
          O link chegou incompleto ou alterado. Peça o link de novo a quem o enviou.
        </p>
        <AcoesDoModal className="mt-6">
          <Button onClick={fechar}>Fechar</Button>
        </AcoesDoModal>
      </Modal>
    );
  }

  // `not-member` — a mesma resposta para quem nunca entrou e para quem saiu (§18).
  return (
    <Modal open onClose={fechar} title="Este link não abre aqui" size="sm">
      <p className="text-body text-text-secondary">
        Ele é de uma comunidade da qual você não faz parte. Para entrar, você precisa de um convite.
      </p>
      <AcoesDoModal className="mt-6">
        <Button variant="secondary" onClick={fechar}>
          Fechar
        </Button>
        <Button
          onClick={() => {
            fechar();
            openJoinCommunity("manual");
          }}
        >
          Colar um convite
        </Button>
      </AcoesDoModal>
    </Modal>
  );
}
