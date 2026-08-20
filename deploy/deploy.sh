#!/bin/bash
# AfroDocs — Script d'installation sur un VPS neuf
#
# Usage :
#   curl -sL https://raw.githubusercontent.com/.../deploy/deploy.sh | bash
#   ou : sudo bash deploy/deploy.sh
#
# Prérequis :
#   - Ubuntu 22.04+ / Debian 12+
#   - Accès root ou sudo
#   - Domaine DNS pointé vers l'IP du serveur
#
# Ce que le script fait :
#   1. Crée l'utilisateur afrodocs
#   2. Installe Node.js LTS + build essentials (pour better-sqlite3)
#   3. Clone le repo et installe les dépendances
#   4. Crée le fichier .env (interactif)
#   5. Build le backend et le frontend
#   6. Installe la systemd unit
#   7. Configure le cron de backup
#   8. (Optionnel) Installe Nginx + certbot

set -euo pipefail

APP_NAME="afrodocs"
APP_USER="afrodocs"
APP_DIR="/opt/$APP_NAME"
NODE_VERSION="20"

log() { echo -e "\033[1;32m[afrodocs]\033[0m $*"; }
warn() { echo -e "\033[1;33m[afrodocs]\033[0m $*"; }
error() { echo -e "\033[1;31m[afrodocs]\033[0m $*" >&2; exit 1; }

# --- Vérifications préalables ---
[ "$(id -u)" -eq 0 ] || error "Ce script doit être lancé en root (sudo)"
command -v git >/dev/null 2>&1 || error "git non installé"

# --- 1. Utilisateur ---
if ! id "$APP_USER" >/dev/null 2>&1; then
    log "Création de l'utilisateur $APP_USER..."
    useradd -r -m -s /bin/bash -d "/home/$APP_USER" "$APP_USER"
fi

# --- 2. Node.js LTS ---
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt "$NODE_VERSION" ]; then
    log "Installation de Node.js $NODE_VERSION LTS..."
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_VERSION}.x" | bash -
    apt-get install -y nodejs build-essential python3
fi
log "Node $(node -v) — npm $(npm -v)"

# --- 3. Clone + dépendances ---
log "Clonage du repo dans $APP_DIR..."
if [ ! -d "$APP_DIR/.git" ]; then
    sudo -u "$APP_USER" git clone <REPO_URL> "$APP_DIR"
else
    log "Repo déjà présent, mise à jour..."
    sudo -u "$APP_USER" git -C "$APP_DIR" pull --ff-only
fi

log "Installation des dépendances..."
sudo -u "$APP_USER" npm --prefix "$APP_DIR/backend" ci
sudo -u "$APP_USER" npm --prefix "$APP_DIR/frontend" ci

# --- 4. Fichier .env ---
ENV_FILE="/etc/$APP_NAME/.env"
if [ ! -f "$ENV_FILE" ]; then
    log "Création de $ENV_FILE..."
    mkdir -p /etc/$APP_NAME
    JWT_SECRET=$(openssl rand -hex 32)
    ADMIN_PASSWORD=$(openssl rand -base64 16)
    cat > "$ENV_FILE" <<ENVEOF
# AfroDocs — Configuration production
# Généré le $(date -Iseconds)

NODE_ENV=production
PORT=3001
HOST=0.0.0.0
DB_PATH=$APP_DIR/backend/data/afrodocs.db

JWT_SECRET=$JWT_SECRET
JWT_EXPIRES_IN=7d

# Remplacer par le domaine réel :
FRONTEND_ORIGIN=https://afrodocs.africa

ADMIN_EMAIL=admin@afrodocs.africa
ADMIN_PASSWORD=$ADMIN_PASSWORD
ADMIN_NAME=Administrateur AfroDocs

# Clé de chiffrement des données sensibles (clés API, SMTP, K-PAY)
# Génération : openssl rand -hex 32
DATA_ENCRYPTION_KEY=$(openssl rand -hex 32)

# SMTP (configurer après déploiement) :
# smtp_host=
# smtp_port=587
# smtp_user=
# smtp_pass=
# smtp_from=
# mail_enabled=0
ENVEOF
    chmod 600 "$ENV_FILE"
    chown "$APP_USER:$APP_USER" "$ENV_FILE"
    log "Fichier .env créé avec secrets aléatoires."
    log "⚠️  ADMIN_PASSWORD : $ADMIN_PASSWORD"
    warn "Changez ce mot de passe après la première connexion !"
else
    log "$APP_NAME existe déjà, .env conservé."
fi

# --- 5. Build ---
log "Build du backend..."
sudo -u "$APP_USER" npm --prefix "$APP_DIR/backend" run build

log "Build du frontend..."
sudo -u "$APP_USER" npm --prefix "$APP_DIR/frontend" run build

# --- 6. systemd ---
log "Installation du service systemd..."
cp "$APP_DIR/deploy/afrodocs-api.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable afrodocs-api
systemctl start afrodocs-api

sleep 2
if systemctl is-active --quiet afrodocs-api; then
    log "Service afrodocs-api démarré ✓"
else
    warn "Service afrodocs-api ne démarre pas — vérifier : journalctl -u afrodocs-api -f"
fi

# --- 7. Backup cron ---
log "Configuration du cron de backup..."
CRON_LINE="0 2 * * * $APP_DIR/deploy/backup.sh >> /var/log/afrodocs-backup.log 2>&1"
(crontab -l 2>/dev/null | grep -v "afrodocs.*backup"; echo "$CRON_LINE") | crontab -
chmod +x "$APP_DIR/deploy/backup.sh"
mkdir -p "$APP_DIR/backend/data" /var/log
chown "$APP_USER:$APP_USER" "$APP_DIR/backend/data"
log "Backup configuré : tous les jours à 02h00"

# --- 8. Health check ---
sleep 1
if curl -sf http://127.0.0.1:3001/api/health >/dev/null 2>&1; then
    log "Health check ✓"
else
    warn "Health check échoué — le service peut encore démarrer..."
fi

# --- Résumé ---
echo ""
log "============================================"
log "  AfroDocs déployé avec succès !"
log "============================================"
log ""
log "Backend  : http://127.0.0.1:3001"
log "Service  : systemctl status afrodocs-api"
log "Logs     : journalctl -u afrodocs-api -f"
log "Backup   : /var/log/afrodocs-backup.log"
log ""
log "Prochaines étapes :"
log "  1. Configurer Nginx/Caddy (voir deploy/nginx.conf ou deploy/Caddyfile)"
log "  2. Configurer le TLS (certbot ou Caddy auto-TLS)"
log "  3. Configurer SMTP dans Admin → Paramètres → E-mail"
log "  4. Tester le flux complet : login → génération → partage"
log "  5. Lancer les tests : cd $APP_DIR/backend && npx tsx scripts/verify*.ts"
log ""
warn "Mot de passe admin : $ADMIN_PASSWORD"
warn "Changez-le immédiatement après la première connexion !"
