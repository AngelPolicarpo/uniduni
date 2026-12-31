import { useEffect, useRef, useState } from "react";
import type { Attachment } from "../../domain/types";
import { api } from "../../ipc/api";

export function useVisivel() {
  const ref = useRef<HTMLDivElement>(null);
  const [visivel, definir] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !ref.current) return;
    const observador = new IntersectionObserver(([entrada]) => definir(!!entrada?.isIntersecting));
    observador.observe(ref.current);
    return () => observador.disconnect();
  }, []);
  return { ref, visivel };
}

const tipos = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "video/mp4", "video/webm"]);

export async function montarPrevia(origem: NonNullable<Attachment["origem"]>, tamanho: number, signal: AbortSignal) {
  const partes: BlobPart[] = [];
  let mime = "";
  for (let offset = 0; offset < tamanho;) {
    signal.throwIfAborted();
    const r = await api.blobPreview({ ...origem, offset });
    signal.throwIfAborted();
    if (!tipos.has(r.mime) || (mime && mime !== r.mime)) throw new Error("Formato inválido");
    mime = r.mime;
    const dados = atob(r.base64);
    if (!dados.length || offset + dados.length > tamanho) throw new Error("Tamanho inválido");
    const bytes = new Uint8Array(dados.length);
    for (let i = 0; i < dados.length; i++) bytes[i] = dados.charCodeAt(i);
    partes.push(bytes);
    offset += dados.length;
  }
  return new Blob(partes, { type: mime });
}
