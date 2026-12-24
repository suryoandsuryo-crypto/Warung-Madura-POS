import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { SCHEMA_SQL } from './schema.js';

export async function migrate(runner = pool) {
  await runner.query(SCHEMA_SQL);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await migrate();
  console.log('Skema database siap.');
  await pool.end();
}
