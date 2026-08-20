#!/bin/bash
# AfroDocs — Script de backup SQLite (nightly cron)
#
# Installation :
#   chmod +x /opt/afrodocs/deploy/backup.sh
#   crontab -e → ajouter : 0 2 * * * /opt/afrodocs/deploy/backup.sh >> /var/log/afrodocs-backup.log 2>&1
#
# Prérequis :
#   - sqlite3 installé (apt install sqlite3)
#   - Chiffrement du backup : GPG ou age (optionnel mais recommandé)
#   - Stockage externe : rclone/S3/B2 (optionnel)

set -euo pipefail

# --- Configuration ---
DB_PATH="${DB_PATH:-/opt/afrodocs/backend/data/afrodocs.db}"
BACKUP_DIR="${BACKUP_DIR:-/opt/afrodocs/backups}"
RETENTION_DAYS=14
ENCRYPT=true
GPG_RECIPIENT="${GPG_RECIPIENT:-}"  # email GPG pour chiffrement

# --- Fonctions ---
log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"
}

error() {
    log "ERREUR: $*" >&2
    exit 1
}

# --- Vérifications ---
command -v sqlite3 >/dev/null 2>&1 || error "sqlite3 non installé (apt install sqlite3)"
[ -f "$DB_PATH" ] || error "Base de données introuvable : $DB_PATH"

mkdir -p "$BACKUP_DIR"

# --- WAL checkpoint (déchiffre le WAL dans le fichier principal) ---
log "WAL checkpoint sur $DB_PATH..."
sqlite3 "$DB_PATH" "PRAGMA wal_checkpoint(TRUNCATE);" || error "Échec du WAL checkpoint"

# --- Backup ---
DATE=$(date +%F)
BACKUP_FILE="$BACKUP_DIR/afrodocs-$DATE.db"

log "Backup vers $BACKUP_FILE..."
sqlite3 "$DB_PATH" ".backup '$BACKUP_FILE'" || error "Échec du backup"

# Vérifier l'intégrité
INTEGRITY=$(sqlite3 "$BACKUP_FILE" "PRAGMA integrity_check;" 2>/dev/null)
[ "$INTEGRITY" = "ok" ] || error "Backup corrompu : $INTEGRITY"

FILESIZE=$(stat -f%z "$BACKUP_FILE" 2>/dev/null || stat -c%s "$BACKUP_FILE" 2>/dev/null)
log "Backup terminé : $BACKUP_FILE ($FILESIZE octets)"

# --- Chiffrement (optionnel) ---
if [ "$ENCRYPT" = true ] && [ -n "$GPG_RECIPIENT" ]; then
    log "Chiffrement GPG..."
    gpg --batch --yes --recipient "$GPG_RECIPIENT" --encrypt "$BACKUP_FILE" || error "Échec du chiffrement"
    rm -f "$BACKUP_FILE"
    log "Backup chiffré : ${BACKUP_FILE}.gpg"
fi

# --- Rétention : supprimer les backups de plus de N jours ---
log "Nettoyage des backups de plus de $RETENTION_DAYS jours..."
find "$BACKUP_DIR" -name "afrodocs-*.db*" -mtime +"$RETENTION_DAYS" -delete -print | while read -r f; do
    log "Supprimé : $f"
done

# --- Stockage externe (optionnel) ---
# Décommenter pour envoyer vers S3/B2/Scaleway :
# rclone copy "$BACKUP_DIR/afrodocs-$DATE.db" remote:afrodocs-backups/ --progress

log "Backup complet."
