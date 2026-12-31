import { useEffect, useRef } from "react";
import { empilharModal } from "../../components/ui/camadaModal";

export function useDialogoDeChamada() {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    // Por cima de outro modal, só o cartão recebe clique: enquanto durar, os avisos e a barra de
    // título são desenhados nele.
    let cederOTopo: (() => void) | undefined;

    function acomodar(): void {
      if (dialog === null) return;
      const outroModal = Array.from(document.querySelectorAll("dialog")).some(
        (d) => d !== dialog && d.matches(":modal"),
      );
      if (outroModal) {
        if (dialog.matches(":modal")) return;
        if (dialog.open) dialog.close();
        dialog.showModal();
        cederOTopo = empilharModal(dialog);
        // O foco inicial de `showModal()` é o primeiro botão (medido: o Recusar, mesmo com
        // `autofocus` no diálogo). Ele vai para o próprio cartão, que tem `tabIndex=-1`: o
        // Enter que vinha do formulário de baixo não pode recusar a chamada.
        dialog.focus({ preventScroll: true });
        return;
      }
      if (dialog.matches(":modal")) {
        // O modal de baixo fechou: o cartão volta a não bloquear nada.
        dialog.close();
        cederOTopo?.();
      }
      if (!dialog.open) {
        // `show()` também roda os "dialog focusing steps" e leva o foco ao primeiro botão
        // (medido: o Recusar nascia focado). Não modal quer dizer não tirar o foco de quem
        // está escrevendo — ele volta para onde estava, e sem dono não fica num botão.
        const anterior = document.activeElement;
        dialog.show();
        if (anterior instanceof HTMLElement && anterior !== document.body) {
          anterior.focus({ preventScroll: true });
        } else if (document.activeElement instanceof HTMLElement && dialog.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      }
    }

    acomodar();
    // Um modal aberto DEPOIS do cartão o deixaria inerte embaixo dele. Observar só o
    // atributo `open` é barato e cobre todo `<dialog>` do produto, sem cada um avisar.
    const observador = new MutationObserver(acomodar);
    observador.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    return () => {
      observador.disconnect();
      cederOTopo?.();
      if (dialog.open) dialog.close();
    };
  }, []);

  return ref;
}
