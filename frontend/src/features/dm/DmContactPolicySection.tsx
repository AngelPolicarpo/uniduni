import { useEffect } from "react";

import { SettingsChoice, SettingsSection } from "../settings/SettingsLayout";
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
    detalhe: "Com as outras pessoas, só você pode começar a conversa.",
  },
];

export function DmContactPolicySection() {
  const policy = useDmStore((s) => s.contactPolicy);

  useEffect(() => {
    void sincronizarPrefsDm();
  }, []);

  return (
    <SettingsSection
      title="Conversas diretas"
      description="Quem pode abrir uma conversa com você"
    >
      <SettingsChoice
        label="Quem pode abrir uma conversa com você"
        options={OPCOES}
        value={policy}
        onChange={(opcao) => void definirPoliticaDeContato(opcao)}
      />
    </SettingsSection>
  );
}
