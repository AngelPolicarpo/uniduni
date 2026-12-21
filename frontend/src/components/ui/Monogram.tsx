import { initialsFrom } from "../../lib/avatar";

/** Marca decorativa. O nome da pessoa ou comunidade identifica o controle. */
export function Monogram({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      data-iniciais={initialsFrom(name)}
      className="pointer-events-none select-none before:content-[attr(data-iniciais)]"
    />
  );
}
