/**
 * O jsdom tem `HTMLDialogElement`, mas não tem `showModal()` nem `close()`, e o `Modal` do
 * produto é um `<dialog>` de verdade (§6). Os testes de render que abrem um modal importam
 * este arquivo, que dá ao jsdom o mínimo que o `Modal` e o `Popover` usam: abrir marca `open`; fechar desmarca
 * e emite `close`, como o navegador faz. Não há top layer nem prisão de foco — o que se mede
 * com isso é o conteúdo do modal, não o comportamento do navegador.
 */
if (typeof HTMLDialogElement !== "undefined") {
  const proto = HTMLDialogElement.prototype;
  if (typeof proto.showModal !== "function") {
    proto.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  // O `Popover` (§6) abre com `show()`: contextual, sem top layer — para o jsdom, só `open`.
  if (typeof proto.show !== "function") {
    proto.show = function show(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (typeof proto.close !== "function") {
    proto.close = function close(this: HTMLDialogElement) {
      if (!this.hasAttribute("open")) return;
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  }
}

// O aviso com um modal aberto é um `popover`, que o jsdom esconde e não sabe abrir.
if (typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover !== "function") {
  HTMLElement.prototype.showPopover = function showPopover(this: HTMLElement) {
    this.style.display = "flex";
  };
  HTMLElement.prototype.hidePopover = function hidePopover(this: HTMLElement) {
    this.style.display = "";
  };
}

export {};
