import rateLimit from 'express-rate-limit';

// Global : 1000 requêtes / 15 min par IP. La SPA appelle plusieurs endpoints
// par écran (doublés en dev par React.StrictMode) : une limite plus basse
// bloque une navigation normale.
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes. Réessayez dans 15 minutes.' },
});

// Auth : 5 tentatives / 15 min par IP (anti brute-force)
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez dans 15 minutes.' },
});

// Admin : 600 requêtes / 15 min par IP. Les routes exigent déjà un compte
// admin authentifié : la limite est un garde-fou anti-abus, pas un verrou.
export const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes admin. Réessayez dans 15 minutes.' },
});

// Register : 3 comptes / heure par IP (anti spam)
export const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de créations de comptes. Réessayez plus tard.' },
});
