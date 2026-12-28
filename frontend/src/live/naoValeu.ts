import { explicarFalha } from "./recusas";

/**
 * O que uma pessoa fez vale na hora para ela, e só depois entra na ordem de todos. Se alguém tinha
 * feito antes algo que a impede, a ação deixa de valer — e a tela, que já a mostrava, tem de dizer
 * por quê. Aqui ficam só as frases.
 */
export interface AcaoQueNaoValeu {
  /** O nome da ação, como `message.edit`. */
  kind: string;
  code: string;
  /** Numa mensagem cujo canal não existe mais, o nome dele, se ainda se sabe. */
  canal?: string | undefined;
}

/** Depois de "Você tinha". O que não está aqui a pessoa não fez por querer, e não ganha aviso. */
const FEITO: Readonly<Record<string, string>> = {
  "message.send": "enviado uma mensagem",
  "message.edit": "editado uma mensagem",
  "message.delete": "apagado uma mensagem",
  "message.pin": "mudado as mensagens fixadas",
  "reaction.set": "reagido a uma mensagem",
  "thread.create": "aberto uma thread",
  "channel.create": "criado um canal",
  "channel.update": "editado um canal",
  "channel.move": "movido um canal",
  "channel.delete": "excluído um canal",
  "channel.syncPermissions": "sincronizado as permissões de um canal",
  "overwrite.set": "mudado as permissões de um canal",
  "category.create": "criado uma categoria",
  "category.rename": "renomeado uma categoria",
  "category.move": "movido uma categoria",
  "category.delete": "excluído uma categoria",
  "role.create": "criado um cargo",
  "role.update": "editado um cargo",
  "role.move": "movido um cargo",
  "role.delete": "excluído um cargo",
  "member.setRoles": "mudado os cargos de alguém",
  "member.setNickname": "mudado um apelido",
  "mod.kick": "expulsado alguém",
  "mod.ban": "banido alguém",
  "mod.revokeBan": "revogado um banimento",
  "mod.timeout": "aplicado um timeout",
  "mod.removeTimeout": "removido um timeout",
  "community.update": "mudado a identidade da comunidade",
  "invite.create": "criado um convite",
  "invite.revoke": "revogado um convite",
};

/** O que se queria já aconteceu pelas mãos de outra pessoa: não há o que avisar. */
const JA_ESTAVA: ReadonlySet<string> = new Set([
  "message.delete E_NOT_FOUND",
  "message.delete E_MESSAGE_DELETED",
  "thread.create E_THREAD_EXISTS",
  "channel.delete E_CHANNEL_NOT_FOUND",
  "category.delete E_CATEGORY_NOT_FOUND",
  "role.delete E_NOT_FOUND",
  "mod.kick E_NOT_FOUND",
  "mod.revokeBan E_NOT_BANNED",
]);

const canalSumiu = (a: AcaoQueNaoValeu): boolean => a.kind === "message.send" && a.code === "E_CHANNEL_NOT_FOUND";

/** O código que diz só "não existe" não diz o quê: isso depende do que se fez. */
function porque({ kind, code }: AcaoQueNaoValeu): string {
  if (code !== "E_NOT_FOUND") return explicarFalha(code);
  if (kind.startsWith("mod.") || kind.startsWith("member.")) return "a pessoa já não está na comunidade";
  if (kind.startsWith("role.")) return "esse cargo não existe mais";
  if (kind.startsWith("invite.")) return "esse convite não existe mais";
  return "a mensagem não existe mais";
}

/** Os avisos de um punhado de ações de uma comunidade: poucos, e cada um diz o que não valeu. */
export function avisosDoQueNaoValeu(acoes: readonly AcaoQueNaoValeu[], comunidade: string | undefined): string[] {
  const avisos: string[] = [];
  const porCanal = new Map<string, number>();
  for (const a of acoes.filter(canalSumiu)) {
    const canal = a.canal === undefined ? "o canal" : `#${a.canal}`;
    porCanal.set(canal, (porCanal.get(canal) ?? 0) + 1);
  }
  const de = comunidade === undefined ? "" : ` de ${comunidade}`;
  for (const [canal, n] of porCanal) {
    const quantas = n === 1 ? "1 mensagem não foi enviada" : `${n} mensagens não foram enviadas`;
    avisos.push(`${quantas}: ${canal}${de} não existe mais.`);
  }

  const outras = acoes.filter((a) => !canalSumiu(a) && FEITO[a.kind] !== undefined && !JA_ESTAVA.has(`${a.kind} ${a.code}`));
  const em = comunidade === undefined ? "" : ` em ${comunidade}`;
  const [primeira] = outras;
  if (outras.length === 1 && primeira !== undefined) {
    avisos.push(`Você tinha ${FEITO[primeira.kind]}${em}, mas isso não valeu: ${porque(primeira)}.`);
  } else if (outras.length > 1) {
    avisos.push(`${outras.length} coisas que você fez${em} não valeram: alguém tinha mudado algo antes.`);
  }
  return avisos;
}
