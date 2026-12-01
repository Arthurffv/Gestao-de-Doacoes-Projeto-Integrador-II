import { Pool } from 'pg';
import { config } from './config';

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 5_000,
});

// Sempre use parâmetros ($1, $2...) — nunca concatene valores do usuário no SQL.
export const query = (texto: string, params: unknown[] = []) => pool.query(texto, params);