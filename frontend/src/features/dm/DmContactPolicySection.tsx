import { useEffect, useId } from "react";

import { cn } from "../../lib/cn";
import { SettingsSection } from "../settings/SettingsLayout";
import { definirPoliticaDeContato, sincronizarPrefsDm } from "../../live/dm";
import { useDmStore } from "../../store/dmStore";
import { OPCAO_COMUNIDADE_EM_COMUM } from "./dmRegras";

/**
 * §31.9 regra 5 — a política local de contato, em §10 3.1 (aba Minha conta, junto da chave).
 *
 * O custo aparece **junto da opção**, e é requisito, não cortesia: com
 * `shared-community` ligada, ninguém de fora consegue falar com você pela primeira vez.
 * A regra é explícita quanto a isso ("o custo, e ele precisa aparecer na UI"), porque é
 * a única defesa real contra Sybil num sistema em que identidade é gratuita (**L-8**) e
 * quem a liga precisa saber o que está trocando.
 *
 * Ela é **local**: não vai para log nenhum, não muda o protocolo e ninguém do outro lado
 * a observa — dizer o contrário faria a DM parecer depender de comunidade, que é
 * exatamente o que §31.9 nega.
 *
 * É uma escolha entre duas: rádio nativo, que já traz as setas e uma parada só de Tab, com o
 * desenho do "Destino" de `ChannelDialogs`.
 */
const OPCOES = [
  {
    id: "anyone" as const,
    titulo: "Qualquer pessoa",
    detalhe: "Quem tiver a sua chave pode mandar um pedido de conversa.",
  },
  {
    id: "shared-community" as const,
    titulo: OPCAO_COMUNIDADE_EM_COMUM,
    detalhe:
      "Ninguém de fora consegue falar com você pela primeira vez; só você pode abrir a conversa.",
  },
];

export function DmContactPolicySection() {
  const policy = useDmStore((s) => s.contactPolicy);
  const id = useId();

  useEffect(() => {
    void sincronizarPrefsDm();
  }, []);

  return (
    <SettingsSection
      title="Conversas diretas"
      // Cada conta é um diretório de dados inteiro (ADR de várias contas): a escolha é dela,
      // não do computador.
      description="Quem pode abrir uma conversa com você. Vale só para esta conta."
    >
      <div role="radiogroup" aria-label="Quem pode abrir uma conversa com você" className="flex flex-col gap-2">
        {OPCOES.map((opcao) => {
          const marcada = policy === opcao.id;
          return (
            <label
              key={opcao.id}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-md border p-3",
                "transition-colors duration-(--duration-fast) ease-out",
                marcada
                  ? "border-accent-readable bg-accent-muted-bg"
                  : "border-border-default hover:border-border-strong",
              )}
            >
              <input
                type="radio"
                name={id}
                checked={marcada}
                onChange={() => void definirPoliticaDeContato(opcao.id)}
                aria-labelledby={`${id}-${opcao.id}`}
                aria-describedby={`${id}-${opcao.id}-efeito`}
                className={cn(
                  "mt-0.5 size-4 shrink-0 cursor-pointer appearance-none rounded-full border border-border-strong bg-surface-primary",
                  "checked:border-[5px] checked:border-accent-default",
                )}
              />
              <span className="min-w-0">
                <span id={`${id}-${opcao.id}`} className="block text-body-emphasis text-text-primary">
                  {opcao.titulo}
                </span>
                <span id={`${id}-${opcao.id}-efeito`} className="mt-0.5 block text-meta text-text-secondary">
                  {opcao.detalhe}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </SettingsSection>
  );
}
