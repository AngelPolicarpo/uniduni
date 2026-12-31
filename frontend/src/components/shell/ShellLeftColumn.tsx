import type { ReactNode } from "react";

import { cn } from "../../lib/cn";
import { useIsMobile } from "../../lib/useMediaQuery";
import { useGradeNaTela } from "../../features/voice/controlesNaGrade";
import { ChannelList } from "./ChannelList";
import { CommunityRail } from "./CommunityRail";
import { IndicadorDoCofre } from "./IndicadorDoCofre";
import { UserBar } from "./UserBar";
import { VoicePanel } from "../../features/voice/VoicePanel";
import { DmCallPanel } from "../../features/dm/DmCallPanel";
import type { Channel, Community } from "../../domain/types";

export interface ShellLeftColumnProps {
  community: Community | undefined;
  activeChannel: Channel | undefined;
  /** §16: o conteúdo (ou a grade de voz) é a tela em foco no Mobile. */
  contentPaneVisible: boolean;
  /**
   * A lista de 240px quando ela **não** é a de canais — hoje, a de conversas de U-33.
   *
   * Ela entra por aqui, e não ao lado da coluna, porque divide os 240px com o painel da chamada
   * e a barra de usuário (§8, 1.1), que ficam embaixo dela.
   */
  lista?: ReactNode;
  inVoice: boolean;
  onSelectChannel: (channelId: string) => void;
  onJoinVoice: (channelId: string) => void;
}

/**
 * Coluna da esquerda: o rail, que desce a janela inteira e forma com a barra de título uma moldura
 * só, e ao lado dele a lista, com a chamada em curso e a barra de usuário embaixo (§8, 1.1). A
 * barra é do shell, não da lista: ela existe mesmo no Hub vazio, onde não há lista nenhuma.
 */
export function ShellLeftColumn({
  community,
  activeChannel,
  contentPaneVisible,
  lista,
  inVoice,
  onSelectChannel,
  onJoinVoice,
}: ShellLeftColumnProps) {
  // §16: com o conteúdo em foco a coluna vira só o rail de 72px, e tudo o que
  // depende de largura sai da tela junto.
  const temLista = Boolean(community) || lista !== undefined;
  const recolhida = temLista && contentPaneVisible;
  const some = cn(recolhida && "hidden tablet:flex");
  const mobile = useIsMobile();
  const grade = useGradeNaTela();
  const perfilNoRail = mobile && recolhida && inVoice && grade;

  return (
    <div
      className={cn(
        "flex min-h-0",
        // Sem lista (Hub vazio, 0.2) não há coluna de 240px: a barra de usuário vai para o pé do
        // rail, na largura dele.
        !temLista && "flex-col",
        // §16: no Mobile a coluna da esquerda **é** a tela enquanto a lista está em foco. Sem
        // isto ela encolhia para os 312px de rail + lista e o resto da janela ficava preto.
        temLista && !contentPaneVisible ? "w-full tablet:w-auto" : "w-auto",
      )}
    >
      <div className={cn("flex min-h-0 shrink-0 flex-col", !temLista && "flex-1")}>
        <CommunityRail />
        <IndicadorDoCofre />
        {perfilNoRail && <UserBar compacta />}
      </div>

      {/*
        No Mobile recolhido somem os filhos, e não a coluna: o painel da chamada carrega o seletor
        de tela aberto, que `display: none` aqui em cima apagaria no meio da escolha.
      */}
      <div
        className={cn(
          "flex min-h-0 flex-col",
          // O canto arredondado encaixa a lista na moldura.
          temLista && "min-w-0 overflow-hidden rounded-tl-lg tablet:flex-none",
          temLista && "tablet:w-60",
          temLista && !recolhida && "flex-1",
        )}
      >
        {lista}

        {community && (
          <ChannelList
            community={community}
            activeChannelId={activeChannel?.id}
            onSelectChannel={onSelectChannel}
            onJoinVoice={onJoinVoice}
            className={some}
          />
        )}

        {/* A chamada em curso fica logo acima da barra de usuário e com a
            largura dela (§9, 2.3.1): o que só existe enquanto há chamada.
            Some junto com ela no Mobile, pelo mesmo motivo. */}
        {inVoice && <VoicePanel className={some} />}

        {/*
          §31.15 / U-33 — o mesmo slot, para a chamada de conversa direta. Não coexiste com o
          `VoicePanel`: §15.4 diz "voz é uma só". Ele decide sozinho quando aparecer, porque
          quem sabe se há chamada é a store dela — e porque ele **some** quando a conversa da
          chamada é a que está na tela, onde o cabeçalho já oferece tudo isto e mais.
        */}
        <DmCallPanel className={some} />

        {/* Na chamada estreita o perfil e os controles cabem em coluna no rail. */}
        {!perfilNoRail && <UserBar compacta={!temLista} className={some} />}
      </div>
    </div>
  );
}
