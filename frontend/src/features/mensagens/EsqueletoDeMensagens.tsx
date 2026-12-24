import { Skeleton } from "../../components/ui/Skeleton";

/** §9 2.1 — "carregando histórico (skeleton)": linhas no formato da mensagem. */
export function EsqueletoDeMensagens({ linhas, rotulo }: { linhas: number; rotulo: string }) {
  return (
    <div role="status" aria-label={rotulo} className="flex flex-col gap-5 px-4 py-4">
      {Array.from({ length: linhas }, (_, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <Skeleton className="h-3 w-32" />
            <Skeleton className={i % 2 === 0 ? "h-3 w-3/4" : "h-3 w-1/2"} />
          </div>
        </div>
      ))}
    </div>
  );
}
