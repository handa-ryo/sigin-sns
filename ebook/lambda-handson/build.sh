#!/usr/bin/env bash
# EPUB をビルドする: ./build.sh  →  dist/lambda-handson.epub
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
pandoc metadata.yaml chapters/*.md \
  --from markdown --to epub3 \
  --toc --toc-depth=2 \
  --split-level=1 \
  --highlight-style=breezedark \
  --output dist/lambda-handson.epub
echo "built: dist/lambda-handson.epub"
