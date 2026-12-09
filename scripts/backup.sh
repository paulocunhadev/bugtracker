#!/usr/bin/env bash
# BugTrack — backup automático do banco.
# Gera um snapshot consistente com VACUUM INTO (funciona mesmo com o app aberto,
# em modo WAL), compacta e mantém os N backups mais recentes; o resto é apagado.
#
# Uso:  ./scripts/backup.sh              (detecta compose rodando ou não)
# Env:  BACKUP_DIR       pasta destino   (padrão: <raiz>/server/backups)
#       BACKUP_RETENTION quantos manter  (padrão: 30)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/server/backups}"
RETENTION="${BACKUP_RETENTION:-30}"
TS="$(date +%Y%m%d-%H%M%S)-$$"         # $$ garante nome único mesmo entre execuções no mesmo segundo
SNAP="$BACKUP_DIR/app-$TS.db"          # snapshot cru, antes do gzip
mkdir -p "$BACKUP_DIR"

if command -v docker >/dev/null 2>&1 && docker compose ps app 2>/dev/null | grep -q "running"; then
  echo "[backup] container compose rodando — snapshot de dentro dele"
  SNAP_IN="/tmp/bugtrack-snap-$TS.db"
  docker compose exec -T app node /scripts/snapshot.mjs \
    /app/server/data/app.db "$SNAP_IN"
  CONTAINER="$(docker compose ps -q app)"
  docker cp "$CONTAINER:$SNAP_IN" "$SNAP"
  docker compose exec -T app rm -f "$SNAP_IN"
else
  echo "[backup] modo local — snapshot direto do banco"
  [ -f "$ROOT/server/data/app.db" ] || { echo "[backup] ERRO: $ROOT/server/data/app.db não existe"; exit 1; }
  node "$ROOT/scripts/snapshot.mjs" "$ROOT/server/data/app.db" "$SNAP"
fi

gzip -f "$SNAP"                         # gera app-....db.gz e remove o cru
echo "[backup] OK $BACKUP_DIR/app-$TS.db.gz (retenção: $RETENTION)"

# retenção: mantém os N mais recentes, apaga os antigos
ls -1 "$BACKUP_DIR"/app-*.db.gz 2>/dev/null | sort -r | tail -n +$((RETENTION + 1)) | xargs -r rm -f
