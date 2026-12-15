#!/usr/bin/env bash
# Builds flo-export-mcp.mcpb: a one-click install bundle for Claude Desktop
# and other MCPB-capable clients. Contains only dist/ and production deps.
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build
rm -rf .bundle && mkdir .bundle
cp -R dist manifest.json package.json package-lock.json README.md LICENSE .bundle/
(cd .bundle && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null)
npx -y @anthropic-ai/mcpb@2.1.2 pack .bundle flo-export-mcp.mcpb
rm -rf .bundle
