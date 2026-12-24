import { useEffect, useState } from "react";
import { api } from "../../ipc/api";
import type { FileItem, LinkItem, MessageDto, Pagina } from "../../ipc/dto";
import { useMessageStore } from "../../store/messageStore";

interface ItemDaAba {
  pinned: MessageDto;
  files: FileItem;
  links: LinkItem;
}

export type AbaDoAcervo = keyof ItemDaAba;

interface Leitura<T> {
  itens: T[];
  lotes: number;
  temMais: boolean;
  falhou: boolean;
}

/** Até onde o filtro vai sozinho: mil arquivos. Além disso, "Carregar mais" continua. */
const LOTES_DO_FILTRO = 40;

async function lerLotes<K extends AbaDoAcervo>(
  aba: K,
  communityId: string,
  channelId: string,
  lotes: number,
): Promise<Leitura<ItemDaAba[K]>> {
  const itens: ItemDaAba[K][] = [];
  let cursor: string | undefined;
  for (let i = 0; i < lotes; i += 1) {
    const pagina = (await api[aba]({
      communityId,
      channelId,
      ...(cursor !== undefined ? { cursor } : {}),
    })) as Pagina<ItemDaAba[K]>;
    itens.push(...pagina.items);
    cursor = pagina.nextCursor;
    if (cursor === undefined) break;
  }
  return { itens, lotes, temMais: cursor !== undefined, falhou: false };
}

/**
 * As fixadas, os arquivos ou os links do canal inteiro (§15.6), em lotes de 25 do mais novo para
 * trás. O painel os tirava das mensagens carregadas, e o que se fixou há um mês não existia.
 *
 * Cada mudança relê os lotes já pedidos: colar um lote novo numa lista velha repetiria ou pularia
 * o item que mudou de página. `itens` é `null` enquanto a primeira leitura não volta.
 */
export function useAcervoDoCanal<K extends AbaDoAcervo>(
  aba: K,
  { communityId, id: channelId }: { communityId: string; id: string },
  filtrando = false,
) {
  const [leitura, setLeitura] = useState<Leitura<ItemDaAba[K]> | null>(null);
  const [pedidos, setPedidos] = useState(1);
  const [tentativa, setTentativa] = useState(0);
  const lotes = filtrando ? Math.max(pedidos, LOTES_DO_FILTRO) : pedidos;
  // Mensagem nova, editada, fixada ou apagada no canal refaz a página dele: é o aviso daqui.
  const paginaDoCanal = useMessageStore((s) => s.remoteMessages[channelId]);

  useEffect(() => {
    let vale = true;
    void lerLotes(aba, communityId, channelId, lotes).then(
      (lida) => {
        if (vale) setLeitura(lida);
      },
      () => {
        if (vale) setLeitura((antes) => ({ itens: [], lotes: 0, temMais: false, ...antes, falhou: true }));
      },
    );
    return () => {
      vale = false;
    };
  }, [aba, communityId, channelId, lotes, tentativa, paginaDoCanal]);

  return {
    itens: leitura?.itens ?? null,
    temMais: leitura?.temMais ?? false,
    falhou: leitura?.falhou ?? false,
    buscandoMais: leitura !== null && !leitura.falhou && leitura.temMais && leitura.lotes < lotes,
    carregarMais: () => setPedidos(lotes + 1),
    tentarDeNovo: () => {
      setLeitura((antes) => (antes === null || antes.itens.length === 0 ? null : { ...antes, falhou: false }));
      setTentativa((n) => n + 1);
    },
  };
}
