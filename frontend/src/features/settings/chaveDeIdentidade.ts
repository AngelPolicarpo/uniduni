/**
 * **U-34** — a chave pública de identidade é um **endereço**, e os textos que a acompanham
 * são normativos.
 *
 * Eles moram aqui, e não dentro do `AccountIdentityTab`, pela mesma razão de `dmRegras.ts`
 * (§107.1): U-34 é sobretudo uma **distinção de texto**, e distinção só é verificável se
 * houver função ou constante a chamar. O texto anterior — "Esta chave existe só neste
 * dispositivo. Ninguém, em lugar nenhum, tem uma cópia dela." — estava colado sob a chave
 * **pública**, e lia como "não compartilhe": o oposto do que §31.8 exige de quem quer receber
 * uma conversa direta.
 */

/**
 * O que a chave **pública** é, e por que entregá-la é o uso normal.
 *
 * **L-24**: ela é o nó na DHT. Não há diretório, não há busca, e §31.8 recusou o rendezvous
 * derivado de segredo compartilhado — quem quiser falar com você pela primeira vez precisa
 * destes 64 caracteres, obtidos por fora do produto.
 */
export const TEXTO_CHAVE_PUBLICA =
  "Este é o seu endereço. Passe a quem quiser que converse com você: não existe busca de pessoas.";

/** **U-28**, texto obrigatório — o que está em claro no disco, na seção "Privacidade" de 3.1. */
export const TEXTO_EM_CLARO_NO_DISCO =
  "As comunidades ficam salvas neste computador sem criptografia adicional. Quem tiver acesso a " +
  "este usuário do sistema consegue ler o histórico. Sua chave de identidade, essa sim, fica " +
  "protegida pelo cofre do sistema operacional.";

/**
 * O que a chave **privada** é, logo depois da frase de U-28 que a chama de chave de identidade.
 *
 * A UI **não** oferece exibir, exportar ou copiar a chave privada, e U-34 declara isso: §3.2
 * item 5 não dá superfície para material de chave, e `identity.export` (U-01) é backup
 * cifrado, não exibição.
 */
export const TEXTO_CHAVE_PRIVADA =
  "Essa é a sua chave privada, a que prova que você é você. Ela existe só neste computador e " +
  "nunca sai dele, a não ser no backup que você fizer, cifrada pela frase secreta.";

/** §3.2, L-2 — o nome do indicador permanente, na barra de título, que leva ao aviso abaixo. */
export const SEM_COFRE = "Sua identidade está sem a proteção do cofre do sistema";

/**
 * §25.8 **L-2** — sem o cofre do sistema, a terceira frase de U-28 é falsa. Este par fica no
 * lugar dela enquanto `core.status` disser `insecure-fallback`, e o núcleo muda sozinho para o
 * cofre no boot em que ele existir.
 */
export const TITULO_SEM_COFRE = `${SEM_COFRE}.`;
export const TEXTO_SEM_COFRE =
  "As comunidades e a sua chave privada ficam legíveis neste computador: quem tiver acesso a este " +
  "usuário do sistema consegue ler o histórico e se passar por você. Ative o GNOME Keyring ou o " +
  "KWallet, e o Uniduni passa a guardar a chave nele na próxima vez que abrir.";

/**
 * A chave pública para leitura na tela.
 *
 * **Inteira, e sem reformatar.** Agrupar em blocos ajudaria a conferir a olho, mas faria o
 * que se vê divergir do que se copia — e a chave é um valor a transportar, não um número a
 * ler em voz alta. Truncar é o que U-34 corrige: truncada ela não é fornecível, e sem
 * fornecê-la ninguém consegue abrir a primeira conversa com você (§31.16.1 `dm.open`).
 *
 * `null` enquanto a identidade não carregou — a tela não inventa placeholder para endereço.
 */
export function chaveParaExibir(publicKey: string | null | undefined): string | null {
  if (typeof publicKey !== "string") return null;
  const chave = publicKey.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(chave) ? chave : null;
}
