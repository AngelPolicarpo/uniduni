// @vitest-environment jsdom
/**
 * O canal excluído entre o desenho e o gesto: a recusa é nomeada como a do núcleo, e a linha diz
 * o que houve. Era um texto técnico nosso, com maiúscula, dentro dos parênteses.
 */
import { expect, it, vi } from "vitest";

vi.mock("../../ipc/api", () => ({
  api: new Proxy({}, { get: () => () => new Promise(() => {}) }),
  cliente: { subscribe: () => () => {}, onResync: () => () => {}, handleCoreEpoch: () => {} },
}));

import { useIdentityStore } from "../../store/identityStore";
import { useMessageStore } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import { useSessao } from "../sessao";
import { iniciarSincronizacao } from "../sincronizacao";

it("fixar mensagem de um canal que acabou de sumir diz que o canal não existe mais", async () => {
  useSessao.setState({ estado: "pronto", iniciar: async () => {} } as never);
  useIdentityStore.setState({ identity: { id: "eu" } as never });
  const showToast = vi.spyOn(useToastStore.getState(), "showToast").mockImplementation(() => "");
  void iniciarSincronizacao();
  await vi.waitFor(() => expect(useMessageStore.getState().escrita).not.toBeNull());
  useMessageStore.getState().setPinned({ id: "m1", channelId: "sumiu", pinned: false, content: "" } as never, true);
  await vi.waitFor(() => expect(showToast).toHaveBeenCalled());
  expect(showToast.mock.calls[0]![0]).toMatch(/: esse canal não existe mais\.$/);
});
