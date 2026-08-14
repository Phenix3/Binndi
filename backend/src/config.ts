import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT || 3001),
  host: process.env.HOST || '0.0.0.0',
  jwtSecret: process.env.JWT_SECRET || 'afrodocs-dev-secret-change-me-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'afrodocs.db'),
  frontendOrigin: process.env.FRONTEND_ORIGIN || '*',
  defaultAdminEmail: process.env.ADMIN_EMAIL || 'admin@afrodocs.africa',
  defaultAdminPassword: process.env.ADMIN_PASSWORD || 'Admin@2026!',
  defaultAdminName: process.env.ADMIN_NAME || 'Administrateur AfroDocs',
};
