/** A recusa do núcleo dentro do modal que a pediu, com o motivo (§15). */
export function Recusa({ texto }: { texto: string | null }) {
  if (texto === null) return null;
  return (
    <p role="alert" className="rounded-md border border-feedback-danger/40 bg-surface-primary p-3 text-meta text-feedback-danger">
      {texto}
    </p>
  );
}
