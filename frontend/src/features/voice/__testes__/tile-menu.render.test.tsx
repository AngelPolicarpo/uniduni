// @vitest-environment jsdom
/**
 * U-33 (emenda de 2026-12-10) — o tile da chamada abre o menu de membro no botão direito,
 * no ponto do gesto, como a linha de participante da lista de canais. O clique continua
 * abrindo o perfil.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { VoiceParticipant } from "../../../domain/types";
import { VoiceTile } from "../VoiceTile";

const BIA = "bb".repeat(32);
const participante: VoiceParticipant = {
  identityId: BIA,
  speaking: false,
  muted: false,
  deafened: false,
  cameraOn: false,
  sharingScreen: false,
  connectionToMe: "ok",
};

afterEach(cleanup);

describe("menu de membro no tile da chamada", () => {
  it("botão direito entrega a pessoa e o ponto; o clique segue abrindo o perfil", () => {
    const onOpenMenu = vi.fn();
    const onOpenProfile = vi.fn();
    render(
      <ul>
        <VoiceTile
          communityId="c1"
          participant={participante}
          isLocal={false}
          onOpenProfile={onOpenProfile}
          onOpenMenu={onOpenMenu}
        />
      </ul>,
    );
    const tile = screen.getByRole("button");
    // O jsdom não mede: sem retângulo, o ponto do clique cairia "fora" e viraria o canto.
    vi.spyOn(tile, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 360));
    expect(fireEvent.contextMenu(tile, { clientX: 300, clientY: 200 })).toBe(false);
    expect(onOpenMenu).toHaveBeenCalledWith(BIA, { x: 300, y: 200 }, new DOMRect(300, 200, 0, 0));
    expect(onOpenProfile).not.toHaveBeenCalled();
    fireEvent.click(tile);
    // Pelo teclado, o centro do tile.
    expect(onOpenProfile).toHaveBeenCalledWith(BIA, new DOMRect(320, 180, 0, 0));
  });

  it("o perfil abre ao lado do clique, e não no canto de um tile do tamanho da tela", () => {
    vi.useFakeTimers();
    const onOpenProfile = vi.fn();
    render(
      <ul>
        <VoiceTile communityId="c1" participant={participante} isLocal={false} onOpenProfile={onOpenProfile} />
      </ul>,
    );
    fireEvent.click(screen.getByRole("button"), { detail: 1, clientX: 900, clientY: 500 });
    vi.runAllTimers();
    vi.useRealTimers();
    const ancora = onOpenProfile.mock.calls[0]![1] as DOMRect;
    expect([ancora.left, ancora.top, ancora.width]).toEqual([900, 500, 0]);
  });

  it("sem quem trate o menu, o botão direito segue para o sistema", () => {
    render(
      <ul>
        <VoiceTile communityId="c1" participant={participante} isLocal={false} onOpenProfile={() => {}} />
      </ul>,
    );
    expect(fireEvent.contextMenu(screen.getByRole("button"))).toBe(true);
  });
});
