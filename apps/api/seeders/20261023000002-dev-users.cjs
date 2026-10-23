'use strict';

// Тестовые пользователи ТОЛЬКО для разработки (admin / moderator / artist / listener).
// Пароль берётся из SEED_USER_PASSWORD (см. .env.example), в коде его нет.
// Повторный запуск идемпотентен. В production не выполняется.

const bcrypt = require('bcryptjs');

const USERS = [
  { username: 'admin', displayName: 'Администратор', role: 'admin' },
  { username: 'moderator', displayName: 'Модератор', role: 'moderator' },
  { username: 'artist', displayName: 'Тестовый артист', role: 'artist' },
  { username: 'listener', displayName: 'Тестовый слушатель', role: 'listener' },
];

const emailOf = (username) => `${username}@volna.local`;

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Сид dev-users нельзя запускать в production');
    }
    const password = process.env.SEED_USER_PASSWORD;
    if (!password) {
      throw new Error('Задайте SEED_USER_PASSWORD в .env (см. .env.example)');
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const now = new Date();
    const sql = queryInterface.sequelize;

    for (const user of USERS) {
      await sql.query(
        `INSERT INTO users (email, password_hash, display_name, username, role, created_at, updated_at)
         VALUES (:email, :passwordHash, :displayName, :username, :role, :now, :now)
         ON CONFLICT (username) DO NOTHING`,
        {
          replacements: {
            email: emailOf(user.username),
            passwordHash,
            displayName: user.displayName,
            username: user.username,
            role: user.role,
            now,
          },
        },
      );
    }

    // профиль артиста для пользователя artist
    await sql.query(
      `INSERT INTO artists (user_id, name, slug, bio, source, created_at, updated_at)
       SELECT id, :name, :slug, :bio, 'local', :now, :now FROM users WHERE username = 'artist'
       ON CONFLICT (slug) DO NOTHING`,
      {
        replacements: {
          name: 'Тестовый артист',
          slug: 'test-artist',
          bio: 'Демо-профиль артиста для разработки.',
          now,
        },
      },
    );
  },

  async down(queryInterface) {
    const sql = queryInterface.sequelize;
    await sql.query(`DELETE FROM artists WHERE slug = 'test-artist'`);
    await sql.query('DELETE FROM users WHERE email IN (:emails)', {
      replacements: { emails: USERS.map((u) => emailOf(u.username)) },
    });
  },
};
