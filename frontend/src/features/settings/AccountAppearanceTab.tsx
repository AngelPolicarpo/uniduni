import { ColorPicker } from "../../components/ui/ColorPicker";
import type { AmostraDeCor, EscolhaDeCor } from "../../components/ui/ColorPicker";
import { Button } from "../../components/ui/Button";
import { HEX_DO_CATALOGO } from "../../ipc/cores";
import { DESTAQUE_PADRAO, CONTRASTE_MINIMO_DO_DESTAQUE } from "../../lib/tema";
import { useSettingsStore } from "../../store/settingsStore";
import { SettingsSection } from "./SettingsLayout";

/**
 * As escolhas rápidas: o accent do produto e as matizes do catálogo (§5.4). Nada aqui é
 * catálogo de protocolo — a cor de destaque é local —, as amostras são só atalhos.
 */
const AMOSTRAS: readonly AmostraDeCor[] = [
  { id: "padrao", hex: DESTAQUE_PADRAO, label: "Violeta (padrão)" },
  { id: "azul", hex: HEX_DO_CATALOGO["role-blue"], label: "Azul" },
  { id: "verde", hex: HEX_DO_CATALOGO["role-green"], label: "Verde" },
  { id: "dourado", hex: HEX_DO_CATALOGO["role-gold"], label: "Dourado" },
  { id: "vermelho", hex: HEX_DO_CATALOGO["role-red"], label: "Vermelho" },
  { id: "rosa", hex: HEX_DO_CATALOGO["role-pink"], label: "Rosa" },
];

/** O valor guardado → a escolha que o seletor desenha. */
function escolhaDoDestaque(cor: string | null): EscolhaDeCor {
  if (cor === null) return { tipo: "curada", id: "padrao" };
  const amostra = AMOSTRAS.find((a) => a.hex === cor);
  return amostra ? { tipo: "curada", id: amostra.id } : { tipo: "livre", hex: cor };
}

/** A escolha do seletor → o valor guardado (`null` é o padrão de `tokens.css`). */
function destaqueDaEscolha(escolha: EscolhaDeCor): string | null {
  if (escolha.tipo === "livre") return escolha.hex;
  if (escolha.id === "padrao") return null;
  return AMOSTRAS.find((a) => a.id === escolha.id)?.hex ?? null;
}

/**
 * §10, 3.1 — aba Aparência. O tema continua um só (escuro); o que se escolhe é a cor de
 * destaque, só para esta conta e só neste computador (emenda de 2026-12-08).
 */
export function AccountAppearanceTab() {
  const corDeDestaque = useSettingsStore((s) => s.corDeDestaque);
  const setCorDeDestaque = useSettingsStore((s) => s.setCorDeDestaque);

  return (
    <>
      <SettingsSection title="Cor de destaque">
        <p className="text-body text-text-secondary">
          A cor dos botões principais, links, seleção e menções. Vale só para
          você, nesta conta e neste computador: ninguém mais vê a sua escolha.
        </p>
        <ColorPicker
          label="Cor"
          amostras={AMOSTRAS}
          value={escolhaDoDestaque(corDeDestaque)}
          onChange={(escolha) => setCorDeDestaque(destaqueDaEscolha(escolha))}
          aviso={{
            fundo: "#0e0f14",
            minimo: CONTRASTE_MINIMO_DO_DESTAQUE,
            texto: "Pouco contraste com o fundo escuro: alguns controles podem ficar difíceis de distinguir.",
          }}
        />
        {corDeDestaque !== null && (
          <Button variant="secondary" size="sm" className="self-start" onClick={() => setCorDeDestaque(null)}>
            Restaurar padrão
          </Button>
        )}
      </SettingsSection>

      <SettingsSection title="Tema">
        {/* §10, 3.1: informativo, sem toggle que não faz nada. */}
        <p className="text-body text-text-primary">
          Tema escuro (único disponível nesta versão)
        </p>
        <p className="text-meta text-text-tertiary">
          A hierarquia visual vem de superfícies por elevação, não de
          sombra — um tema claro exigiria repensar essa escala inteira.
        </p>
      </SettingsSection>
    </>
  );
}
