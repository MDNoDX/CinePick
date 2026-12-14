import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

// Prefer a single connection URL (Neon / Vercel Postgres); fall back to Cloud SQL admin settings.
const url = process.env['DATABASE_URL_UNPOOLED'] || process.env['DATABASE_URL'] || process.env['POSTGRES_URL'];

function cloudSqlCredentials() {
  const host = process.env['SQL_HOST'];
  const database = process.env['SQL_DB_NAME'];
  const user = process.env['SQL_ADMIN_USER'];
  const password = process.env['SQL_ADMIN_PASSWORD'];
  if (!host || !database || !user || !password) {
    throw new Error('Set DATABASE_URL, or SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER and SQL_ADMIN_PASSWORD.');
  }
  return { host, user, password, database, ssl: false as const };
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: url ? { url } : cloudSqlCredentials(),
  verbose: true,
});
