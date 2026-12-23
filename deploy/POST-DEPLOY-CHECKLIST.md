# Binndi — Checklist post-déploiement

Exécuter **15 minutes** après le premier déploiement. Cocher chaque item.

---

## ✅ Infrastructure

- [ ] `systemctl status binndi-api` → **active (running)**
- [ ] `curl http://127.0.0.1:3001/api/health` → `{"ok":true,...}`
- [ ] `journalctl -u binndi-api --since "10 min ago"` → pas d'erreurs
- [ ] DNS résolu : `dig binndi.com` → IP du serveur
- [ ] HTTPS valide : `curl -I https://binndi.com` → `200 OK`

## ✅ Sécurité

- [ ] `NODE_ENV=production` dans `/etc/binndi/.env`
- [ ] `JWT_SECRET` différent de la valeur de développement
- [ ] `ADMIN_PASSWORD` différent de `Admin@2026!`
- [ ] `DATA_ENCRYPTION_KEY` défini (64 caractères hex)
- [ ] `FRONTEND_ORIGIN` pas de `*`
- [ ] `PUBLIC_URL` = adresse publique de l'application (K-PAY y confirme les paiements)
- [ ] `ALLOW_SIMULATED_PURCHASES` absent (sinon les crédits sont offerts)
- [ ] `assertSafeConfig()` passée au démarrage (pas de warnings dans les logs)
- [ ] Rate limiting actif : `for i in $(seq 1 10); do curl -s -o /dev/null -w "%{http_code}" http://localhost:3001/api/auth/login; done` → 429 après 5 tentatives

## ✅ Authentification

- [ ] Login admin : https://binndi.com → page de connexion
- [ ] Register d'un utilisateur de test → redirection vers le dashboard
- [ ] Logout → reconnexion nécessaire
- [ ] Cookie `binndi_access` présent (HttpOnly, 15 min)
- [ ] Cookie `binndi_refresh` présent (HttpOnly, 30 jours)

## ✅ Fonctionnalités

- [ ] Types de documents listés dans le wizard
- [ ] Génération d'un document avec le fournisseur IA configuré
- [ ] Modification (rework) d'un document généré
- [ ] Export PDF/DOCX fonctionne
- [ ] Partage WhatsApp ouvre wa.me avec le lien
- [ ] PWA : menu "Installer l'application" visible sur mobile

## ✅ SMTP (email)

- [ ] SMTP configuré dans Admin → Paramètres → E-mail
- [ ] E-mail de test reçu (bouton "Tester")
- [ ] Relance du sondage (B4) envoyée après 7 jours
- [ ] Avertissement de blocage envoyé quand seuil atteint

## ✅ Paiements (K-PAY)

- [ ] Clés API K-PAY configurées (sandbox d'abord)
- [ ] Mode sandbox activé
- [ ] Webhook URL enregistrée : `https://binndi.com/api/payments/webhook/kpay`

## ✅ Sauvegardes

- [ ] Cron backup actif : `crontab -l | grep binndi`
- [ ] Première sauvegarde produite : `sudo /opt/binndi/deploy/backup.sh` → « Sauvegarde vérifiée »
- [ ] Restauration essayée dans une base vide :
  `sudo -u postgres createdb essai_restauration`, puis
  `sudo cat /opt/binndi/backups/<fichier>.dump | sudo -u postgres pg_restore --no-owner --exit-on-error -d essai_restauration`
- [ ] Copie de `/etc/binndi/.env` gardée hors du serveur (`DATA_ENCRYPTION_KEY`)
- [ ] Copie des sauvegardes hors du serveur (`rclone`, voir `backup.sh`)

## ✅ Monitoring

- [ ] Probe uptime configurée (UptimeRobot, Uptime Kuma, etc.) sur `/api/health`
- [ ] Logs journald : `journalctl -u binndi-api --since "1 heure" | grep -c error` → 0

## ✅ Smoke test complet

1. Aller sur https://binndi.com
2. Créer un compte
3. Générer un document (type lettre, pays Cameroun)
4. Modifier le document (rework)
5. Exporter en PDF
6. Partager via WhatsApp
7. Se déconnecter
8. Se reconnecter
9. Vérifier que le document est toujours présent

---

**Si tout est coché** : le déploiement est validé. Passer à la phase suivante (acquisition utilisateurs, activation paiement réel, etc.).
