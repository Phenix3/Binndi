#!/bin/bash
# Binndi — Sauvegarde PostgreSQL (cron de nuit, et avant chaque mise à jour par deploy.sh)
#
# Usage : sudo /opt/binndi/deploy/backup.sh
#
# La base est celle de DATABASE_URL, prise dans l'environnement ou dans /etc/binndi/.env.
# Prérequis : pg_dump et pg_restore, d'une version au moins égale à celle du serveur.
#
# Restaurer (remplace le contenu de la base visée) :
#   pg_restore --clean --if-exists --no-owner --exit-on-error --dbname="$DATABASE_URL" fichier.dump
#
# ⚠️ Conserver aussi /etc/binndi/.env à part : sans sa DATA_ENCRYPTION_KEY, les clés
#    K-PAY et SMTP contenues dans la sauvegarde sont illisibles.

set -euo pipefail
umask 077 # les sauvegardes contiennent des données personnelles

ENV_FILE="${ENV_FILE:-/etc/binndi/.env}"
BACKUP_DIR="${BACKUP_DIR:-/opt/binndi/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
GPG_RECIPIENT="${GPG_RECIPIENT:-}" # adresse d'une clé GPG publique, pour chiffrer (recommandé)

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }
error() { log "ERREUR: $*" >&2; exit 1; }

command -v pg_dump >/dev/null 2>&1 || error "pg_dump non installé (apt install postgresql-client)"
command -v pg_restore >/dev/null 2>&1 || error "pg_restore non installé (apt install postgresql-client)"

# Lecture ciblée : le fichier .env n'est pas un script shell, il ne faut pas l'exécuter.
if [ -z "${DATABASE_URL:-}" ] && [ -r "$ENV_FILE" ]; then
    DATABASE_URL=$(sed -n 's/^DATABASE_URL=//p' "$ENV_FILE" | tail -n 1)
fi
[ -n "${DATABASE_URL:-}" ] || error "DATABASE_URL introuvable (environnement ou $ENV_FILE)"

# Le mot de passe passe par l'environnement : dans les arguments, `ps` le montrerait.
if [[ "$DATABASE_URL" =~ ^(postgres(ql)?://[^:/@]+):([^@]*)@(.*)$ ]]; then
    encoded="${BASH_REMATCH[3]}"
    DATABASE_URL="${BASH_REMATCH[1]}@${BASH_REMATCH[4]}"
    PGPASSWORD=$(printf '%b' "${encoded//%/\\x}")
    export PGPASSWORD
fi

mkdir -p "$BACKUP_DIR"
BACKUP_FILE="$BACKUP_DIR/binndi-$(date +%F-%H%M%S).dump"
PARTIAL="$BACKUP_FILE.partiel"
trap 'rm -f "$PARTIAL"' EXIT

log "Sauvegarde vers $BACKUP_FILE..."
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$PARTIAL" || error "Échec de pg_dump"

# Relire tout le fichier : une archive tronquée échoue ici, pas le jour de la restauration.
pg_restore --file=/dev/null "$PARTIAL" || error "Sauvegarde illisible"
CONTENTS=$(pg_restore --list "$PARTIAL")
grep -q 'TABLE DATA public users ' <<<"$CONTENTS" || error "Sauvegarde sans table users : mauvaise base ?"

mv "$PARTIAL" "$BACKUP_FILE"
log "Sauvegarde vérifiée : $BACKUP_FILE ($(stat -c%s "$BACKUP_FILE") octets)"

if [ -n "$GPG_RECIPIENT" ]; then
    log "Chiffrement GPG..."
    gpg --batch --yes --recipient "$GPG_RECIPIENT" --encrypt "$BACKUP_FILE" || error "Échec du chiffrement"
    rm -f "$BACKUP_FILE"
    log "Sauvegarde chiffrée : $BACKUP_FILE.gpg"
fi

# Atteint seulement après une sauvegarde réussie : un échec répété ne vide pas le dossier.
# Les anciennes sauvegardes SQLite (.db) ne sont pas touchées.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'binndi-*.dump*' -mtime +"$RETENTION_DAYS" -print -delete |
    while read -r f; do log "Supprimé (plus de $RETENTION_DAYS jours) : $f"; done

# --- Copie hors du serveur (à activer : une panne de disque emporterait tout) ---
# rclone copy "$BACKUP_DIR" remote:binndi-backups/

log "Terminé."
