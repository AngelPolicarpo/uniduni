/** O relógio deste computador está errado: a hora daqui em diante é a certa mais `LAB_RELOGIO` ms. */
module.exports = function erra(adianta) {
  const Certo = Date;
  globalThis.Date = class Date extends Certo {
    constructor(...a) {
      if (a.length === 0) super(Certo.now() + adianta);
      else super(...a);
    }
    static now() {
      return Certo.now() + adianta;
    }
  };
};
