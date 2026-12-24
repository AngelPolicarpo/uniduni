// @vitest-environment jsdom
/**
 * §3.2 e §25.8 (L-2) — quem aceita criar a identidade sem o cofre do sistema precisa ver isso para
 * sempre, e não só na tela do aceite: o shell não tinha indicador nenhum.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";

import type { CoreStatus } from "../../../ipc/dto";
import { useSessao } from "../../../live/sessao";
import { useUiStore } from "../../../store/uiStore";
import { ShellLeftColumn } from "../ShellLeftColumn";

const NOME = "Sua identidade está sem a proteção do cofre do sistema";
const inicial = { sessao: useSessao.getState(), ui: useUiStore.getState() };

function coluna(keystore: CoreStatus["keystore"], contentPaneVisible = false) {
  useSessao.setState({ estado: "pronto", status: { keystore } as CoreStatus });
  render(
    <ShellLeftColumn
      community={undefined}
      activeChannel={undefined}
      contentPaneVisible={contentPaneVisible}
      lista={<div />}
      inVoice={false}
      onSelectChannel={() => {}}
      onJoinVoice={() => {}}
    />,
  );
}

beforeEach(() => {
  useSessao.setState(inicial.sessao, true);
  useUiStore.setState(inicial.ui, true);
});
afterEach(cleanup);

it("sem o cofre, o escudo leva a Minha conta, na seção Privacidade", () => {
  coluna("insecure-fallback");
  fireEvent.click(screen.getByRole("button", { name: NOME }));
  expect(useUiStore.getState()).toMatchObject({ overlay: "account-settings", abaDaConta: "privacidade" });
});

it("não some com o conteúdo em foco no Mobile, que recolhe a barra de usuário", () => {
  coluna("insecure-fallback", true);
  expect(screen.getByRole("button", { name: NOME }).closest(".hidden")).toBeNull();
});

it("com o cofre, nada aparece", () => {
  coluna("secure");
  expect(screen.queryByRole("button", { name: NOME })).toBeNull();
});
