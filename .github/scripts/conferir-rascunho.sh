#!/usr/bin/env bash
set -euo pipefail
tag=$1
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Tag inválida"; exit 1; }
v=${tag#v}
dados=$(gh release view "$tag" --json isDraft,tagName,assets)
jq -e --arg tag "$tag" '.isDraft and .tagName == $tag' <<<"$dados" >/dev/null || {
  echo "A release $tag precisa estar em rascunho"; exit 1;
}
for nome in "Uniduni-$v-windows-x64-instalador.exe" "Uniduni-$v-windows-x64-instalador.exe.blockmap" \
            "Uniduni-$v-windows-x64-portable.exe" "Uniduni-$v-linux-x86_64.AppImage" latest.yml latest-linux.yml; do
  jq -e --arg nome "$nome" 'any(.assets[]; .name == $nome and .size > 0 and .state == "uploaded")' \
    <<<"$dados" >/dev/null || { echo "Arquivo ausente ou incompleto em $tag — $nome"; exit 1; }
done
if jq -e 'any(.assets[]; .name | test("\\.(appx|msix)$"; "i"))' <<<"$dados" >/dev/null; then
  echo "O pacote da Store não deve entrar na release do GitHub"; exit 1
fi
