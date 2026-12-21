import { useState, type ReactNode } from "react";
import { ContextoRascunhos, criarRascunhos } from "../../store/rascunhos";

export function RascunhosDaConta({ children }: { children: ReactNode }) {
  const [store] = useState(criarRascunhos);
  return <ContextoRascunhos.Provider value={store}>{children}</ContextoRascunhos.Provider>;
}
