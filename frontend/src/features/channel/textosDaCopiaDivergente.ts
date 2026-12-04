/**
 * §18.9 (emenda de 2026-12-02, B70) — as frases da comunidade bifurcada, separadas do
 * componente para o teste ler sem render (B20).
 *
 * O que elas não podem dizer: que algo foi perdido (a cópia local continua inteira até ser
 * excluída), nem que o membro escolhe um ramo (quem escreve no log é o host).
 */
export type TextosDaCopiaDivergente = {
  readonly titulo: string;
  readonly corpo: string;
  readonly botaoManter: string;
  readonly aposManter: string;
  readonly confirmarManter: { readonly titulo: string; readonly corpo: string };
  readonly confirmarExcluir: string;
};

export function textosDaCopiaDivergente(nome: string, hospedoAqui: boolean): TextosDaCopiaDivergente {
  if (hospedoAqui) {
    return {
      titulo: `${nome} foi hospedada de dois computadores ao mesmo tempo`,
      corpo:
        "Esta identidade abriu a comunidade neste computador e em outro, e as duas cópias " +
        "divergiram. O que já está aqui continua legível, mas ninguém escreve até você " +
        "escolher qual computador fica com ela: neste, “Continuar hospedando aqui”; no " +
        "outro, “Excluir esta cópia”.",
      botaoManter: "Continuar hospedando aqui",
      aposManter: `${nome} continua hospedada neste computador. Exclua a cópia do outro.`,
      confirmarManter: {
        titulo: `Continuar hospedando ${nome} aqui?`,
        corpo:
          "Esta cópia passa a ser a da comunidade, e a escrita volta. Depois, exclua a " +
          "cópia do outro computador. Quem ficou com a cópia de lá vai precisar de um " +
          "convite novo para voltar.",
      },
      confirmarExcluir:
        "As mensagens, os arquivos baixados e o histórico desta cópia saem deste " +
        "computador agora, junto com a hospedagem. A comunidade continua só no computador " +
        "que ficou com ela. Isto não tem desfazer.",
    };
  }
  return {
    titulo: `As cópias de ${nome} divergiram`,
    corpo:
      "Quem hospeda abriu esta comunidade em dois computadores ao mesmo tempo, e esta cópia " +
      "não bate com a de outra pessoa. O que já está aqui continua legível; escrever fica " +
      "suspenso. Quando quem hospeda tiver escolhido o computador que fica, use “Verificar " +
      "de novo”: se este aviso voltar, esta cópia ficou para trás — exclua-a e peça um " +
      "convite novo.",
    botaoManter: "Verificar de novo",
    aposManter: `Verificando ${nome} de novo. Se o aviso voltar, esta cópia ficou para trás.`,
    confirmarManter: { titulo: "", corpo: "" },
    confirmarExcluir:
      "As mensagens, os arquivos baixados e o histórico desta cópia saem deste computador " +
      "agora. Para voltar à comunidade, você vai precisar de um convite novo. Isto não tem " +
      "desfazer.",
  };
}
