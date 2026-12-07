// @vitest-environment jsdom
/**
 * B20 — render de `TextField` (§132.7, emenda de §8.7). O que a função pura não pega é a
 * LIGAÇÃO: o campo com `limiteCp` não pode levar `maxLength` ao DOM (que conta UTF-16 e
 * cortava um nome de vinte emojis no meio de um par substituto), e o contador conta na
 * mesma unidade do log.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { TextField } from "../TextField";

afterEach(cleanup);

function Campo(props: { limiteCp?: number; maxLength?: number; inicial?: string }) {
  const [valor, setValor] = useState(props.inicial ?? "");
  return (
    <TextField
      label="Nome"
      value={valor}
      onChange={setValor}
      showCounter
      {...(props.limiteCp !== undefined ? { limiteCp: props.limiteCp } : {})}
      {...(props.maxLength !== undefined ? { maxLength: props.maxLength } : {})}
    />
  );
}

const EMOJI = "😀"; // um code point, duas unidades UTF-16

describe("TextField com teto em code points (§8.7)", () => {
  it("não leva `maxLength` ao DOM e aceita vinte emojis num teto de 32", () => {
    render(<Campo limiteCp={32} />);
    const campo = screen.getByLabelText("Nome") as HTMLInputElement;
    expect(campo.hasAttribute("maxlength")).toBe(false);
    fireEvent.change(campo, { target: { value: EMOJI.repeat(20) } });
    expect(campo.value).toBe(EMOJI.repeat(20));
    expect(screen.getByText("20/32")).toBeTruthy();
  });

  it("clampa por code point: nunca corta um par substituto ao meio", () => {
    render(<Campo limiteCp={32} />);
    const campo = screen.getByLabelText("Nome") as HTMLInputElement;
    fireEvent.change(campo, { target: { value: EMOJI.repeat(40) } });
    expect([...campo.value]).toHaveLength(32);
    expect(campo.value).toBe(EMOJI.repeat(32));
    expect(screen.getByText("32/32")).toBeTruthy();
  });

  it("sem `limiteCp`, o teto continua sendo o `maxLength` do DOM, contado em UTF-16", () => {
    render(<Campo maxLength={10} inicial={EMOJI} />);
    const campo = screen.getByLabelText("Nome") as HTMLInputElement;
    expect(campo.getAttribute("maxlength")).toBe("10");
    expect(screen.getByText("2/10")).toBeTruthy();
  });
});
