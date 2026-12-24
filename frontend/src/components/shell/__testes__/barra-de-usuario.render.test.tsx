// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useDmCallStore } from "../../../store/dmCallStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useUiStore } from "../../../store/uiStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { UserBar } from "../UserBar";

beforeEach(() => {
  useIdentityStore.setState({
    identity: {
      id: "ana", displayName: "Ana", handle: "@ana", avatarColor: "accent",
      publicKey: "aa".repeat(32), createdAt: "2026-01-01", presence: "online",
    },
  });
});

afterEach(() => {
  cleanup();
  useIdentityStore.setState(useIdentityStore.getInitialState(), true);
  useUiStore.setState(useUiStore.getInitialState(), true);
  useDmCallStore.setState(useDmCallStore.getInitialState(), true);
  useVoiceStore.setState(useVoiceStore.getInitialState(), true);
});

it("no Hub vazio, o avatar é o único botão da barra e abre a conta pelo teclado", async () => {
  const user = userEvent.setup();
  render(<UserBar compacta />);
  const avatar = screen.getByRole("button");
  expect(avatar.getAttribute("aria-description")).toBe("Online");
  await user.tab();
  expect(document.activeElement).toBe(avatar);
  expect((await screen.findByRole("tooltip")).textContent).toBe("Ana · Configurações de conta");
  await user.keyboard("{Enter}");
  expect(useUiStore.getState()).toMatchObject({ overlay: "account-settings", abaDaConta: "account" });
});

it("na barra compacta, os controles de áudio acompanham a chamada direta", () => {
  render(<UserBar compacta />);
  const chamada = useDmCallStore.getState();
  act(() => chamada.recebendo({ conversationId: "dm", peerKey: "bb".repeat(32) }));
  expect(screen.getAllByRole("button")).toHaveLength(1);
  act(() => chamada.conectou());
  expect(screen.getByRole("button", { name: "Silenciar microfone" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Ensurdecer" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Configurações de conta" })).toBeNull();
  act(() => chamada.encerrou());
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

it("com a lista aberta, as preferências de áudio e a engrenagem continuam disponíveis fora de chamada", () => {
  render(<UserBar />);
  expect(screen.getByRole("button", { name: "Silenciar microfone" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Ensurdecer" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Configurações de conta" })).toBeTruthy();
});
