/**
 * §15.3 — as caixas nativas dos comandos `main-confirmed`.
 *
 * Arquivo próprio, sem `electron`, para que o `smoke:contas` compare esta cópia com a do núcleo
 * (`COMANDOS_CONFIRMADOS`, em `core/src/l3/ipcMain`): `main/index.ts` abre janela ao ser
 * importado (§114.5) e nada dentro dele é alcançável fora de um app inteiro.
 */

export type CaixaDeConfirmacao = { titulo: string; detalhe: string; botao: string; escopo: string | null };

/**
 * §15.3 emendado — a tabela fechada do que a caixa nativa diz, por comando.
 *
 * Vive aqui, e não no renderer, pela razão que a emenda dá: se o texto viesse de quem pede,
 * um renderer comprometido escolheria a frase que o usuário aceitaria. A cópia é declarada
 * no processo main porque `l3/ipcMain` do núcleo é ESM carregado só dentro do
 * `utilityProcess`; a fonte normativa das duas é a mesma tabela de §15.3, e o núcleo é quem
 * de fato recusa (`comandoConfirmado`) o nome que não estiver nela.
 */
export const CAIXA_POR_COMANDO: Readonly<Record<string, CaixaDeConfirmacao>> = {
  'identity.wipe': {
    // §15.3/§3.6 (emenda de 2026-12-08) — o wipe é da CONTA. O detalhe ganha a linha
    // "Conta: <nome> (@handle)", lida do registro pelo main (`detalheDaCaixa`).
    titulo: 'Remover esta conta deste computador?',
    detalhe:
      'A identidade, as comunidades e as mensagens locais desta conta são apagadas deste computador. As outras contas não são tocadas. Não há desfazer.',
    botao: 'Remover conta',
    escopo: null,
  },
  'identity.export': {
    titulo: 'Exportar a identidade?',
    detalhe: 'Grava um backup cifrado pela frase secreta que você digitou. Quem tiver o arquivo e a frase tem a sua identidade.',
    botao: 'Exportar',
    escopo: null,
  },
  'identity.import': {
    titulo: 'Restaurar uma identidade de um backup?',
    detalhe: 'A identidade do arquivo escolhido passa a ser a desta conta.',
    botao: 'Restaurar',
    escopo: null,
  },
  'community.end': {
    titulo: 'Encerrar a comunidade?',
    detalhe: 'Quem está conectado cai, e a comunidade deixa de existir para todos os membros.',
    botao: 'Encerrar',
    escopo: 'communityId',
  },
  'community.forget': {
    titulo: 'Esquecer esta comunidade?',
    detalhe: 'A réplica local é apagada desta máquina. A comunidade continua existindo para os outros.',
    botao: 'Esquecer',
    escopo: 'communityId',
  },
  'community.assumeHost': {
    titulo: 'Assumir a hospedagem?',
    detalhe: 'Cria a continuação da comunidade sob esta máquina; os membros precisam reentrar.',
    botao: 'Assumir',
    escopo: 'communityId',
  },
  'core.reproject': {
    titulo: 'Reprojetar o estado?',
    detalhe: 'O núcleo congela enquanto reabre o estado a partir do log. Nada é perdido.',
    botao: 'Reprojetar',
    escopo: 'communityId',
  },
  'blob.reveal': {
    titulo: 'Abrir este arquivo compactado?',
    detalhe: 'O arquivo será aberto pelo aplicativo que o sistema associar a ele.',
    botao: 'Abrir',
    escopo: 'blobId',
  },
  'dm.forget': {
    titulo: 'Esquecer esta conversa?',
    detalhe: 'As mensagens locais desta conversa são apagadas desta máquina.',
    botao: 'Esquecer',
    escopo: 'conversationId',
  },
};
