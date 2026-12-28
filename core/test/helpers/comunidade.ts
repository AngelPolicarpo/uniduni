// Uma comunidade de teste já formada: quem criou, e quem entrou pelo convite dela.
import { ate, type Pessoa } from './pessoas.ts';

export type Casa = { readonly communityId: string; readonly canal: string; readonly codigo: string };
/** `criador` cria e convida; os outros entram, e todos se veem. */
export async function formaCasa(criador: Pessoa, outros: readonly Pessoa[], nome = 'Casa'): Promise<Casa> {
  const { communityId, defaultChannelId: canal } = await criador.pede<{ communityId: string; defaultChannelId: string }>('community.create', { name: nome, iconColor: 2 });
  const { code: codigo } = await criador.pede<{ code: string }>('invite.create', { communityId });
  for (const p of outros) await entra(p, codigo);
  const todos = [criador, ...outros];
  for (const p of todos) await ate(`${p.nome} ver todos`, () => todos.every((x) => p.core.comunidades.de(communityId)?.ds.members.get(x.key)?.state === 'active'));
  return { communityId, canal, codigo };
}
export async function entra(p: Pessoa, codeOrLink: string): Promise<{ readonly communityId: string; readonly pending: boolean }> {
  const r = await p.pede<{ communityId: string; pending: boolean }>('invite.redeem', { codeOrLink });
  await ate(`${p.nome} entrar`, () => p.core.comunidades.de(r.communityId)?.estado === 'dentro', 30_000);
  return r;
}
/** Manda, e espera estar gravada aqui. Volta o id da mensagem. */
export async function manda(p: Pessoa, casa: Casa, content: string, mais: Record<string, unknown> = {}): Promise<string> {
  const r = await p.pede<{ opId: string }>('message.send', { communityId: casa.communityId, channelId: casa.canal, content, ...mais });
  const d = await p.aviso('message.accepted', (x) => x['opId'] === r.opId);
  return String(d['messageId']);
}
export async function todosLeem(pessoas: readonly Pessoa[], casa: Casa, texto: string, ms?: number): Promise<void> {
  await Promise.all(pessoas.map((p) => ate(`${p.nome} ler "${texto}"`, async () => (await p.textos(casa.communityId, casa.canal)).includes(texto), ms)));
}
export type Mensagem = { readonly id: string; readonly content: string | null; readonly deleted: boolean; readonly pinned: boolean; readonly editedAt?: number; readonly ref: string; readonly reactions: { emoji: string; count: number; mine: boolean }[]; readonly attachment?: Record<string, unknown>; readonly thread?: { threadId: string; replyCount: number } };
export const le = (p: Pessoa, casa: Casa, messageId: string): Promise<Mensagem> => p.pede<Mensagem>('query.message', { communityId: casa.communityId, messageId });
/** O estado de todos é o mesmo? A mesma quantidade de ações, e as mesmas mensagens na mesma ordem. */
export async function iguais(pessoas: readonly Pessoa[], casa: Casa, ms = 20_000): Promise<void> {
  await ate('todos com o mesmo registro', async () => {
    const v = await Promise.all(pessoas.map(async (p) => `${p.core.comunidades.de(casa.communityId)?.seq}|${(await p.textos(casa.communityId, casa.canal)).join('·')}`));
    if (new Set(v).size > 1) throw new Error(v.join('  /  '));
    return true;
  }, ms);
}
