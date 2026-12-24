import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { useToastStore } from "../../store/toastStore";
import { esquecerHerancaDaContaNova } from "../../store/persistenciaPorConta";
import { contaAberta, nomeDaConta, outrasContas, ponteDeContas, useContasDoComputador } from "./contasDoComputador";

/**
 * U-35 (emenda de 2026-12-08) — a terceira porta da 0.1 numa conta adicionada: "Voltar para
 * <conta>". Só aparece quando a conta aberta está vazia e existe outra com identidade; voltar
 * DESCARTA a conta vazia (§3.6: no máximo uma sem identidade), e o main reabre a outra.
 */
export function VoltarParaOutraConta({ desabilitado = false }: { desabilitado?: boolean }) {
  const lista = useContasDoComputador((s) => s.lista);
  const carregar = useContasDoComputador((s) => s.carregar);
  const showToast = useToastStore((s) => s.showToast);
  const [voltando, setVoltando] = useState(false);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const aberta = contaAberta(lista);
  const destino = outrasContas(lista)[0];
  if (ponteDeContas() === null || aberta === undefined || aberta.resumo !== null || destino === undefined) return null;

  async function voltar(): Promise<void> {
    const ponte = ponteDeContas();
    if (ponte === null || destino === undefined) return;
    setVoltando(true);
    esquecerHerancaDaContaNova();
    const r = await ponte.descartarNova(destino.id).catch(() => ({ ok: false as const, code: "E_INTERNAL" }));
    // Com `ok`, o main recarrega o documento na outra conta.
    if (!r.ok) {
      setVoltando(false);
      showToast(r.code === "E_BUSY" ? "Esta conta ainda está abrindo. Tente de novo em instantes." : "Não foi possível voltar agora.", "error");
    }
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      className="mt-1 w-full"
      disabled={desabilitado}
      loading={voltando}
      leadingIcon={<ArrowLeft size={16} strokeWidth={2} />}
      onClick={() => void voltar()}
    >
      Voltar para {nomeDaConta(destino)}
    </Button>
  );
}
