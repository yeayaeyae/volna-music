'use strict';

// Базовые жанры каталога. Идемпотентен: повторный запуск не создаёт дубликатов.

const GENRES = [
  { slug: 'rock', name: 'Рок' },
  { slug: 'pop', name: 'Поп' },
  { slug: 'hip-hop', name: 'Хип-хоп' },
  { slug: 'electronic', name: 'Электроника' },
  { slug: 'jazz', name: 'Джаз' },
  { slug: 'classical', name: 'Классика' },
  { slug: 'indie', name: 'Инди' },
  { slug: 'metal', name: 'Метал' },
  { slug: 'ambient', name: 'Эмбиент' },
  { slug: 'lounge', name: 'Лаунж' },
  { slug: 'folk', name: 'Фолк' },
  { slug: 'rnb', name: 'R&B' },
  { slug: 'soundtrack', name: 'Саундтреки' },
  { slug: 'reggae', name: 'Регги' },
  { slug: 'latin', name: 'Латино' },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const now = new Date();
    for (const genre of GENRES) {
      await queryInterface.sequelize.query(
        `INSERT INTO genres (name, slug, created_at, updated_at)
         VALUES (:name, :slug, :now, :now)
         ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, updated_at = EXCLUDED.updated_at`,
        { replacements: { ...genre, now } },
      );
    }
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DELETE FROM genres WHERE slug IN (:slugs)', {
      replacements: { slugs: GENRES.map((g) => g.slug) },
    });
  },
};
