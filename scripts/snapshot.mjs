// Snapshot consistente do banco para backup — usa só node:sqlite (zero dependências).
// VACUUM INTO cria uma cópia fechada mesmo com o banco aberto (WAL).
// Uso: node scripts/snapshot.mjs <banco.db> <saida.db>
import { DatabaseSync } from 'node:sqlite';

const [src, dest] = process.argv.slice(2);
if (!src || !dest) {
  console.error('uso: snapshot.mjs <banco.db> <saida.db>');
  process.exit(1);
}

// VACUUM INTO aceita apenas literais na SQL — escapa aspas simples
const db = new DatabaseSync(src);
db.prepare(`VACUUM INTO '${dest.replace(/'/g, "''")}'`).run();
db.close();
console.log('snapshot ok');
