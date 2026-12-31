# ビルドして Cloudflare Workers へ直接アップロードする
# 初回は事前に: npx cf auth login（README.md の権限の一覧を付ける）
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
npm run deploy
if ($LASTEXITCODE -ne 0) { throw "deploy failed: $LASTEXITCODE" }
