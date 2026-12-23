#!/bin/bash
# Binndi — Installation sur un VPS neuf, puis mises à jour (relancer le même script)
#
# Usage :
#   sudo REPO_URL=<adresse git du dépôt> DOMAIN=<votre domaine> bash deploy.sh   # première installation
#   sudo bash /opt/binndi/deploy/deploy.sh                                       # mise à jour
#
# Prérequis :
#   - Ubuntu 22.04+ / Debian 12+
#   - Accès root ou sudo
#   - Domaine DNS pointé vers l'IP du serveur
#
# Ce que le script fait :
#   1. Crée l'utilisateur binndi
#   2. Installe Node.js LTS et PostgreSQL
#   3. Clone le repo et installe les dépendances
#   4. Crée la base PostgreSQL et le fichier .env
#   5. Build le backend et le frontend
#   6. Installe la systemd unit
#   7. Configure le cron de sauvegarde
#
# Une mise à jour sauvegarde la base avant de redémarrer le service (qui applique les migrations).

set -euo pipefail

APP_NAME="binndi"
APP_USER="binndi"
APP_DIR="/opt/$APP_NAME"
NODE_VERSION="22"
ENV_FILE="/etc/$APP_NAME/.env"
REPO_URL="${REPO_URL:-}"
DOMAIN="${DOMAIN:-}"
ADMIN_PASSWORD=""

log() { echo -e "\033[1;32m[binndi]\033[0m $*"; }
warn() { echo -e "\033[1;33m[binndi]\033[0m $*"; }
error() { echo -e "\033[1;31m[binndi]\033[0m $*" >&2; exit 1; }

# --- Vérifications préalables ---
[ "$(id -u)" -eq 0 ] || error "Ce script doit être lancé en root (sudo)"
command -v git >/dev/null 2>&1 || error "git non installé"
[ -d "$APP_DIR/.git" ] || [ -n "$REPO_URL" ] || error "REPO_URL est nécessaire pour une première installation"
# Pas de domaine par défaut : K-PAY enverrait les confirmations de paiement à cette adresse.
[ -f "$ENV_FILE" ] || [ -n "$DOMAIN" ] || error "DOMAIN est nécessaire pour une première installation (ex. DOMAIN=app.exemple.com)"

# L'application s'appelait AfroDocs. Ce script ne déplace pas une ancienne installation :
# continuer en créerait une seconde, sur une base vide.
if [ -d /opt/afrodocs ] || [ -f /etc/afrodocs/.env ]; then
    error "Ancienne installation AfroDocs trouvée (/opt/afrodocs ou /etc/afrodocs). Déplacez-la vers $APP_DIR et /etc/$APP_NAME avant de relancer."
fi

has_database_url() { [ -f "$ENV_FILE" ] && grep -q '^DATABASE_URL=.' "$ENV_FILE"; }

# Une installation antérieure à PostgreSQL garde ses données dans un fichier SQLite, que ce
# script ne convertit pas : continuer démarrerait l'application sur une base vide.
if [ -s "$APP_DIR/backend/data/afrodocs.db" ] && ! has_database_url; then
    error "Données SQLite trouvées dans $APP_DIR/backend/data/afrodocs.db. Transférez-les vers PostgreSQL et ajoutez DATABASE_URL à $ENV_FILE avant de relancer."
fi

# --- 1. Utilisateur ---
if ! id "$APP_USER" >/dev/null 2>&1; then
    log "Création de l'utilisateur $APP_USER..."
    useradd -r -m -s /bin/bash -d "/home/$APP_USER" "$APP_USER"
fi

# --- 2. Node.js LTS ---
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt "$NODE_VERSION" ]; then
    log "Installation de Node.js $NODE_VERSION LTS..."
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_VERSION}.x" | bash -
    apt-get install -y nodejs
fi
if ! has_database_url && ! command -v pg_ctlcluster >/dev/null 2>&1; then
    log "Installation de PostgreSQL..."
    apt-get update
    apt-get install -y postgresql
fi
log "Node $(node -v) — npm $(npm -v)"

# --- 3. Clone + dépendances ---
log "Clonage du repo dans $APP_DIR..."
if [ ! -d "$APP_DIR/.git" ]; then
    install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
    sudo -u "$APP_USER" git clone "$REPO_URL" "$APP_DIR"
else
    log "Repo déjà présent, mise à jour..."
    sudo -u "$APP_USER" git -C "$APP_DIR" pull --ff-only
fi

log "Installation des dépendances..."
sudo -u "$APP_USER" npm --prefix "$APP_DIR/backend" ci
sudo -u "$APP_USER" npm --prefix "$APP_DIR/frontend" ci

# --- 4. Base PostgreSQL + fichier .env ---
EXISTING_DB=0
DATABASE_URL=""
if has_database_url; then
    EXISTING_DB=1
else
    log "Création de la base PostgreSQL $APP_NAME..."
    systemctl enable --now postgresql
    DB_PASSWORD=$(openssl rand -hex 24)
    # Mot de passe transmis par l'entrée standard, pas par les arguments.
    sudo -u postgres psql -v ON_ERROR_STOP=1 -q <<SQLEOF
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$APP_USER') THEN CREATE ROLE "$APP_USER" LOGIN; END IF;
END \$\$;
ALTER ROLE "$APP_USER" PASSWORD '$DB_PASSWORD';
SELECT 'CREATE DATABASE "$APP_NAME" OWNER "$APP_USER"' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$APP_NAME') \gexec
SQLEOF
    DATABASE_URL="postgresql://$APP_USER:$DB_PASSWORD@127.0.0.1:5432/$APP_NAME"
fi

if [ ! -f "$ENV_FILE" ]; then
    log "Création de $ENV_FILE..."
    mkdir -p /etc/$APP_NAME
    JWT_SECRET=$(openssl rand -hex 32)
    ADMIN_PASSWORD=$(openssl rand -base64 16)
    cat > "$ENV_FILE" <<ENVEOF
# Binndi — Configuration production
# Généré le $(date -Iseconds)

NODE_ENV=production
PORT=3001
HOST=0.0.0.0
DATABASE_URL=$DATABASE_URL

JWT_SECRET=$JWT_SECRET
JWT_EXPIRES_IN=7d

FRONTEND_ORIGIN=https://$DOMAIN
# Adresse où K-PAY confirme les paiements :
PUBLIC_URL=https://$DOMAIN

ADMIN_EMAIL=admin@$DOMAIN
ADMIN_PASSWORD=$ADMIN_PASSWORD
ADMIN_NAME=Administrateur Binndi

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
    log "$ENV_FILE existe déjà, conservé."
    if [ -n "$DATABASE_URL" ]; then
        printf '\nDATABASE_URL=%s\n' "$DATABASE_URL" >> "$ENV_FILE"
        log "DATABASE_URL ajoutée."
    fi
fi

# --- 5. Build ---
log "Build du backend..."
sudo -u "$APP_USER" npm --prefix "$APP_DIR/backend" run build

log "Build du frontend..."
sudo -u "$APP_USER" npm --prefix "$APP_DIR/frontend" run build

# --- 6. Sauvegarde avant migration, puis systemd ---
chmod +x "$APP_DIR/deploy/backup.sh"
if [ "$EXISTING_DB" -eq 1 ]; then
    log "Sauvegarde de la base avant mise à jour..."
    ENV_FILE="$ENV_FILE" "$APP_DIR/deploy/backup.sh" || error "Sauvegarde impossible : service non redémarré."
fi
# Exigé par ReadWritePaths dans l'unité systemd.
install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR/backend/data"

log "Installation du service systemd..."
cp "$APP_DIR/deploy/binndi-api.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable binndi-api
systemctl restart binndi-api

sleep 5
if systemctl is-active --quiet binndi-api; then
    log "Service binndi-api démarré ✓"
else
    warn "Service binndi-api ne démarre pas — vérifier : journalctl -u binndi-api -f"
fi

# --- 7. Backup cron ---
log "Configuration du cron de backup..."
CRON_LINE="0 2 * * * $APP_DIR/deploy/backup.sh >> /var/log/binndi-backup.log 2>&1"
{ crontab -l 2>/dev/null | grep -v "binndi.*backup" || true; echo "$CRON_LINE"; } | crontab -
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
log "  Binndi déployé avec succès !"
log "============================================"
log ""
log "Backend  : http://127.0.0.1:3001"
log "Service  : systemctl status binndi-api"
log "Logs     : journalctl -u binndi-api -f"
log "Backup   : /var/log/binndi-backup.log"
log ""
log "Prochaines étapes :"
log "  1. Configurer Nginx/Caddy (voir deploy/nginx.conf ou deploy/Caddyfile)"
log "  2. Configurer le TLS (certbot ou Caddy auto-TLS)"
log "  3. Configurer SMTP dans Admin → Paramètres → E-mail"
log "  4. Tester le flux complet : login → génération → partage"
log "  5. Lancer les tests : cd $APP_DIR/backend && npm test (serveur PostgreSQL de test, voir README)"
log ""
log "  6. Copier $ENV_FILE en lieu sûr : sans lui, les sauvegardes sont en partie illisibles"
if [ -n "$ADMIN_PASSWORD" ]; then
    warn "Mot de passe admin : $ADMIN_PASSWORD"
    warn "Changez-le immédiatement après la première connexion !"
fi
