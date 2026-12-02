#!/usr/bin/env bash
# Construye las imágenes del laboratorio a partir de las etiquetas de Git:
#   lab-before → gpath-lab-api:before y gpath-lab-web:before
#   lab-after  → gpath-lab-api:after  y gpath-lab-web:after
#
# Uso:
#   bash security-lab/build.sh                 # imágenes locales (arquitectura del equipo)
#   bash security-lab/build.sh --arm64-export  # además exporta .tar arm64 para la VM de OCI
set -euo pipefail

cd "$(dirname "$0")/.."
lab_dir=security-lab
build_dir="$lab_dir/.build"
export_arm64=false
[[ "${1:-}" == "--arm64-export" ]] && export_arm64=true

for version in before after; do
  tag="lab-$version"
  context="$build_dir/$version"
  revision=$(git rev-parse "$tag^{commit}")
  echo "==> $tag ($revision)"
  rm -rf "$context" && mkdir -p "$context"
  git -c core.autocrlf=false archive "$tag" | tar -x -C "$context"
  # release.json identifica la versión exacta dentro de la imagen (/api/release).
  (cd "$context" && RELEASE_REVISION="$revision" RELEASE_DIRTY=false node scripts/write-release.mjs)
  for target in api web; do
    docker build --quiet --target "$target" -t "gpath-lab-$target:$version" "$context"
    if $export_arm64; then
      mkdir -p "$lab_dir/images"
      docker buildx build --platform linux/arm64 --target "$target" \
        -t "gpath-lab-$target:$version" \
        --output "type=docker,dest=$lab_dir/images/gpath-lab-$target-$version-arm64.tar" \
        "$context"
    fi
  done
done

docker image ls --filter 'reference=gpath-lab-*'
