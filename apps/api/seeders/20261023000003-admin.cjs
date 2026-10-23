'use strict';

// Первый администратор из ADMIN_EMAIL / ADMIN_PASSWORD (см. .env.example). Работает и в production.
// Публичная регистрация роль admin не создаёт никогда (US-08.5), поэтому админа заводит этот сид.
// Идемпотентен: существующий пользователь с таким email не меняется (пароль и роль не перезаписываются).
// Если переменные не заданы - сид пропускается.

const bcrypt = require('bcryptjs');

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD ?? '';
    if (!email && !password) {
      console.log('seed admin: ADMIN_EMAIL/ADMIN_PASSWORD не заданы, пропускаю');
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
      throw new Error('ADMIN_EMAIL: некорректный email');
    }
    if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
      throw new Error('ADMIN_PASSWORD: от 8 символов, не более 72 байт');
    }

    const sql = queryInterface.sequelize;
    const [existing] = await sql.query('SELECT id FROM users WHERE email = :email', {
      replacements: { email },
    });
    if (existing.length > 0) {
      console.log(`seed admin: пользователь ${email} уже существует, пропускаю`);
      return;
    }

    const cost = Number(process.env.BCRYPT_COST ?? 12);
    const passwordHash = await bcrypt.hash(password, cost);
    const local = email
      .split('@')[0]
      .replace(/[^a-z0-9_]/g, '_')
      .slice(0, 25);
    const base = local.length >= 3 ? local : `admin_${local}`.slice(0, 25);

    let username = base;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const [taken] = await sql.query('SELECT 1 FROM users WHERE username = :username', {
        replacements: { username },
      });
      if (taken.length === 0) break;
      username = `${base}_${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
    }

    const now = new Date();
    await sql.query(
      `INSERT INTO users (email, password_hash, display_name, username, role, created_at, updated_at)
       VALUES (:email, :passwordHash, 'Администратор', :username, 'admin', :now, :now)`,
      { replacements: { email, passwordHash, username, now } },
    );
    console.log(`seed admin: создан администратор ${email}`);
  },

  async down(queryInterface) {
    const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
    if (!email) return;
    await queryInterface.sequelize.query(
      "DELETE FROM users WHERE email = :email AND role = 'admin'",
      {
        replacements: { email },
      },
    );
  },
};
