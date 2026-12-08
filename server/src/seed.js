// Cria o usuario inicial (se nenhum existir).
// Uso: node src/seed.js <email> <senha> [nome]
import bcrypt from 'bcryptjs';
import db from './db.js';

const [email, password, name = 'Administrador'] = process.argv.slice(2);

if (!email || !password) {
  console.error('Uso: node src/seed.js <email> <senha> [nome]');
  process.exit(1);
}
if (password.length < 8) {
  console.error('A senha precisa ter pelo menos 8 caracteres.');
  process.exit(1);
}

const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
if (existing) {
  console.log(`Usuario "${email}" ja existe (id ${existing.id}). Nada foi feito.`);
  process.exit(0);
}

db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)').run(
  name, email.toLowerCase(), bcrypt.hashSync(password, 12)
);
console.log(`Usuario criado: ${email}`);
