// Como os outros veem quem usa este computador (§6.1, §6.4.2): o nome, as cores e a foto. O registro mora na conta
// (`identity.ts`); daqui ele chega às comunidades e às conversas diretas.
import { checkDisplayName, isAvatarColor, isAvatarImage, isColorRgb } from '../l1/fold/index.ts';
import { avatarImageId } from '../l1/opCodec/index.ts';
import type { DmPayloadOf } from '../l1/dmCodec/index.ts';
import type { IdentityRecord } from '../l0/identity/index.ts';
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { Recusado } from '../l2/escrita/index.ts';
import type { Comunidades } from './comunidades.ts';
import type { DmRuntime } from './dmRuntime.ts';
import type { IdentityService } from './identity.ts';

/** O que o processo principal guarda de cada conta para listá-las sem abrir nada (§15.7 `account.identity`). Sem segredo. */
export type ResumoDaIdentidade = { readonly publicKey: string; readonly handle: string; readonly displayName: string; readonly avatarColor: number };

export type OpcoesDoPerfil = {
  readonly conta: IdentityService['manager'];
  readonly manifest: Pick<ManifestDb, 'listCommunities'>;
  readonly comunidades: Pick<Comunidades, 'de' | 'pronta'>;
  conversas(): Pick<DmRuntime, 'dm' | 'escrever'> | null;
  /** Um aviso que falha não desfaz a mudança: o próximo o leva de novo. */
  aoMudar?(resumo: ResumoDaIdentidade): void;
  diz(nivel: 'warn', texto: string, dado: Readonly<Record<string, unknown>>): void;
};
export type PedidoDePerfil = { readonly displayName?: string; readonly avatarColor?: number; readonly avatarRgb?: number | null; readonly avatarImage?: string | null };

type Aparencia = { avatarColor: number; avatarRgb?: number; avatarImage?: Buffer };
const nao = (field: string): Recusado => ({ ok: false, code: 'E_VALIDATION', field });

export class Perfil {
  readonly #o: OpcoesDoPerfil;
  constructor(o: OpcoesDoPerfil) { this.#o = o; }

  get #registro(): IdentityRecord | null { return this.#o.conta.record; }

  /** `query.identity`. Da foto vai só o nome: os bytes são de `query.avatarImage`, como os de qualquer pessoa. */
  eu(): Readonly<Record<string, unknown>> | null {
    const r = this.#registro;
    return r === null ? null : {
      key: r.publicKeyHex, displayName: r.displayName, handle: r.handle, avatarColor: r.avatarColor, presence: r.presence, createdAt: r.createdAt,
      ...(r.avatarRgb === undefined ? {} : { avatarRgb: r.avatarRgb }),
      ...(r.avatarImage === undefined ? {} : { avatarImageId: avatarImageId(r.avatarImage) }),
    };
  }
  avisa(): void {
    const r = this.#registro;
    if (r === null) return;
    try { this.#o.aoMudar?.({ publicKey: r.publicKeyHex, handle: r.handle, displayName: r.displayName, avatarColor: r.avatarColor }); } catch {}
  }

  // ── A aparência que vai aos outros ────────────────────────────────────────────────────

  /** A cor livre nunca vai sem a cor da paleta: é esta que uma versão antiga desenha, e ela sozinha limparia a livre. */
  #aparencia(comFoto: boolean): Aparencia | null {
    const r = this.#registro;
    return r === null ? null : {
      avatarColor: r.avatarColor,
      ...(r.avatarRgb === undefined ? {} : { avatarRgb: r.avatarRgb }),
      ...(comFoto && r.avatarImage !== undefined && isAvatarImage(r.avatarImage) ? { avatarImage: r.avatarImage } : {}),
    };
  }
  /** Entrar, criar e abrir uma conversa levam só o nome e a cor da paleta. A cor livre e a foto vão logo depois. */
  get #temMais(): boolean { const r = this.#registro; return r !== null && (r.avatarRgb !== undefined || r.avatarImage !== undefined); }
  async completaNaComunidade(communityId: string): Promise<void> {
    const a = this.#temMais ? this.#aparencia(true) : null;
    if (a !== null) await this.#poeNaComunidade(communityId, a);
  }
  async completaNaConversa(conversationId: string): Promise<void> {
    const a = this.#temMais ? this.#aparencia(true) : null;
    if (a !== null) await this.#poeNaConversa(conversationId, a);
  }
  async #poeNaComunidade(communityId: string, payload: Readonly<Record<string, unknown>>): Promise<string | null> {
    const r = await this.#o.comunidades.de(communityId)?.escrita.poe('identity.update', payload);
    if (r?.ok === true) return r.opId;
    this.#o.diz('warn', 'o perfil não foi à comunidade', { communityId, code: r?.code ?? 'E_NOT_FOUND' });
    return null;
  }
  async #poeNaConversa(conversationId: string, payload: DmPayloadOf<'dm.profile'>): Promise<void> {
    try { await this.#o.conversas()?.escrever(conversationId, 'dm.profile', payload); } catch (e) {
      this.#o.diz('warn', 'o perfil não foi à conversa', { code: (e as { code?: string }).code ?? 'E_INTERNAL' });
    }
  }

  // ── Mudar (`identity.update`) ─────────────────────────────────────────────────────────

  /**
   * Vale já neste computador, e vai a cada comunidade de que se participa: a que não puder gravar agora guarda e manda
   * depois. O nome não vai às conversas diretas, que têm cada uma o seu (`dm.setProfile`).
   */
  async muda(a: PedidoDePerfil): Promise<{ readonly ok: true; readonly queued: readonly { readonly communityId: string; readonly opId: string }[] } | Recusado> {
    const { displayName, avatarColor, avatarRgb } = a;
    if (this.#registro === null) return { ok: false, code: 'E_NO_IDENTITY' };
    if (displayName === undefined && avatarColor === undefined && avatarRgb === undefined && a.avatarImage === undefined) return nao('displayName');
    if (displayName !== undefined && !checkDisplayName(displayName).ok) return nao('displayName');
    // Quem escolhe a cor livre é que sabe qual da paleta é a mais próxima: o núcleo não conhece as cores do tema.
    if (avatarColor === undefined ? avatarRgb !== undefined : !isAvatarColor(avatarColor)) return nao('avatarColor');
    if (avatarRgb != null && !isColorRgb(avatarRgb)) return nao('avatarRgb');
    // `null` e vazia tiram a foto. A que vem chega em base64, e sai no formato fechado de §8.6.
    const foto = a.avatarImage === undefined ? undefined : a.avatarImage === null || a.avatarImage === '' ? null : Buffer.from(a.avatarImage, 'base64');
    if (foto != null && !isAvatarImage(foto)) return nao('avatarImage');

    this.#o.conta.updateProfile({
      ...(displayName === undefined ? {} : { displayName }), ...(avatarColor === undefined ? {} : { avatarColor }),
      ...(avatarRgb === undefined ? {} : { avatarRgb }), ...(foto === undefined ? {} : { avatarImage: foto }),
    });
    this.avisa();
    // A foto só vai quando muda: são 16 KiB em cada comunidade. Vazia, tira a que estava lá.
    const aparencia = avatarColor === undefined && foto === undefined ? {} : { ...this.#aparencia(false), ...(foto === undefined ? {} : { avatarImage: foto ?? Buffer.alloc(0) }) };
    const mudou = { ...(displayName === undefined ? {} : { displayName }), ...aparencia };
    const queued: { communityId: string; opId: string }[] = [];
    for (const { community_id: communityId, estado } of this.#o.manifest.listCommunities()) {
      if (estado !== 'dentro' && estado !== 'entrando') continue;
      await this.#o.comunidades.pronta(communityId);
      const opId = await this.#poeNaComunidade(communityId, mudou);
      if (opId !== null) queued.push({ communityId, opId });
    }
    if (Object.keys(aparencia).length > 0) {
      const conversas = this.#o.conversas()?.dm.listar().filter((c) => c.state === 'accepted' || c.state === 'pending-out') ?? [];
      await Promise.all(conversas.map((c) => this.#poeNaConversa(c.conversation_id, aparencia)));
    }
    return { ok: true, queued };
  }
}
