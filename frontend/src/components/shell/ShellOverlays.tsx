import { lazy, Suspense } from "react";
import { LoaderCircle } from "lucide-react";
import { ChannelDialogs } from "../../features/channels/ChannelDialogs";
import { CreateCommunityModal } from "../../features/communities/CreateCommunityModal";
import { JoinCommunityOverlay } from "../../features/invites/JoinCommunityOverlay";
import { RelayConsentModal } from "../../features/voice/RelayConsentModal";
import { useUiStore } from "../../store/uiStore";
import { DmPedidoDeConversa } from "../../features/dm/DmPedidoDeConversa";
import type { Community } from "../../domain/types";

const AccountSettings = lazy(async () => ({
  default: (await import("../../features/settings/AccountSettings")).AccountSettings,
}));
const CommunitySettings = lazy(async () => ({
  default: (await import("../../features/settings/CommunitySettings")).CommunitySettings,
}));

export interface ShellOverlaysProps {
  community: Community | undefined;
}

/**
 * Camada de sobreposição do shell: modais de comunidade, configurações e
 * diálogos de canal. Todos vivem acima da árvore de conteúdo e são decididos
 * pelo `overlay` do `uiStore`.
 *
 * **O aviso de saída do host saiu daqui (U-06).** Ele não é overlay do shell: chega antes
 * do shell existir, e disputava o slot único de `overlay` com o que já estava aberto —
 * abrir o aviso apagava a criação de comunidade ou o editor de cargos, e cancelar o
 * fechamento não os trazia de volta. Além disso, o shell decidia renderizá-lo a partir da
 * SUA cópia do impacto, que podia estar vazia enquanto a cópia do ouvinte não estava: o
 * main recebia "vou perguntar" e nada aparecia até o prazo de 10 s vencer. Agora quem
 * responde ao main é quem desenha, no `HostExitListener` da raiz.
 */
export function ShellOverlays({ community }: ShellOverlaysProps) {
  const overlay = useUiStore((state) => state.overlay);
  const closeOverlay = useUiStore((state) => state.closeOverlay);

  return (
    <>
      {overlay === "create-community" && <CreateCommunityModal />}
      {overlay === "join-community" && <JoinCommunityOverlay layout="modal" />}
      <Suspense fallback={
        // Só surge se demorar, e sem véu: o do modal entra do zero, e um depois do outro piscava
        // a janela inteira.
        <div className="absolute inset-0 z-40 grid place-items-center animate-se-demorar">
          <p role="status" className="flex items-center gap-3 rounded-xl border border-border-default bg-surface-elevated px-4 py-3 text-body text-text-primary shadow-elevated">
            <LoaderCircle className="shrink-0 motion-safe:animate-spin" size={16} strokeWidth={2} aria-hidden="true" />
            Abrindo as configurações…
          </p>
        </div>
      }>
        {overlay === "account-settings" && <AccountSettings onClose={closeOverlay} />}
        {overlay === "community-settings" && community && (
          <CommunitySettings key={community.id} community={community} onClose={closeOverlay} />
        )}
      </Suspense>

      {/* §10, 3.4 — gestão de canais e categorias, disparada da lista. */}
      {community && <ChannelDialogs key={community.id} community={community} />}

      <RelayConsentModal />

      {/* U-33 (emenda de 2026-12-10) — pedir conversa a um membro, aberto pelo menu ou
          pelo popover, que fecham ao escolher. */}
      <DmPedidoDeConversa />
    </>
  );
}
