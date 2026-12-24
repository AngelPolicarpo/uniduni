// @vitest-environment jsdom
/** `backend-v2.md` §16.4 — o painel da fila do karaokê diz o que é verdade para quem olha. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { FilaKaraokê } from "../FilaKaraoke";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
type Fila = Parameters<typeof FilaKaraokê>[0]["fila"];

function painel(fila: Fila, semVoz = false) {
  render(
    <FilaKaraokê
      fila={fila}
      motivo={null}
      communityId="c1"
      localId={EU}
      semVoz={semVoz}
      podeModerar={false}
      entrarNaFila={vi.fn()}
      sairDaFila={vi.fn()}
      moderar={vi.fn(async () => undefined)}
      findMember={() => undefined}
    />,
  );
}
const fila = (turn: string | null, espera: string[] = [], open = true): Fila => ({
  channelId: "palco",
  open,
  items: espera.map((keyHex) => ({ keyHex, queuedAt: 1 })),
  turn: turn === null ? null : { keyHex: turn, endsAt: Date.now() + 30_000 },
});

afterEach(cleanup);

it("sem fila conhecida, não a dá por fechada", () => {
  painel(null);
  expect(screen.queryByText("fila fechada")).toBeNull();
});

it("fechada, diz e não oferece a entrada", () => {
  painel(fila(null, [], false));
  expect(screen.getByText("fila fechada")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Entrar na fila" })).toBeNull();
});

it("na espera, diz o lugar", () => {
  painel(fila(BIA, ["cc".repeat(32), EU]));
  expect(screen.getByText("Você é o nº 2 da fila")).toBeTruthy();
});

it("com a vez e o microfone fechado, pede o microfone", () => {
  painel(fila(EU), true);
  expect(screen.getByText("É a sua vez. Ative o microfone para cantar.")).toBeTruthy();
});
