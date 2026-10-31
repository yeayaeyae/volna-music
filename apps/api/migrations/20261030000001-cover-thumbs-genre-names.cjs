'use strict';

// 1) albums.cover_thumb_key - превью обложки (~200 px) в бакете covers; null - превью нет.
// 2) Русские названия жанров, уже лежащих в БД (раньше импорт Jamendo создавал «Country», «Blues»...).
//    Справочник дублирует packages/shared/src/genres.ts (миграция не импортирует код приложения);
//    API всё равно подставляет название из справочника, так что расхождение безвредно.

const GENRE_NAMES_RU = {
  rock: 'Рок',
  pop: 'Поп',
  'hip-hop': 'Хип-хоп',
  rap: 'Рэп',
  electronic: 'Электроника',
  jazz: 'Джаз',
  classical: 'Классика',
  indie: 'Инди',
  metal: 'Метал',
  ambient: 'Эмбиент',
  lounge: 'Лаунж',
  folk: 'Фолк',
  rnb: 'R&B',
  'r-b': 'R&B',
  soundtrack: 'Саундтреки',
  reggae: 'Регги',
  latin: 'Латино',
  country: 'Кантри',
  blues: 'Блюз',
  punk: 'Панк',
  'punk-rock': 'Панк-рок',
  'hard-rock': 'Хард-рок',
  hardrock: 'Хард-рок',
  'heavy-metal': 'Хеви-метал',
  alternative: 'Альтернатива',
  'alternative-rock': 'Альтернативный рок',
  'indie-rock': 'Инди-рок',
  'pop-rock': 'Поп-рок',
  dance: 'Танцевальная',
  disco: 'Диско',
  funk: 'Фанк',
  soul: 'Соул',
  gospel: 'Госпел',
  world: 'Этника',
  experimental: 'Экспериментальная',
  instrumental: 'Инструментальная',
  acoustic: 'Акустика',
  orchestral: 'Оркестровая',
  cinematic: 'Кинематографическая',
  'new-age': 'Нью-эйдж',
  newage: 'Нью-эйдж',
  'singer-songwriter': 'Авторская песня',
  singersongwriter: 'Авторская песня',
  chillout: 'Чилаут',
  downtempo: 'Даунтемпо',
  'easy-listening': 'Лёгкая музыка',
  easylistening: 'Лёгкая музыка',
  house: 'Хаус',
  techno: 'Техно',
  trance: 'Транс',
  dubstep: 'Дабстеп',
  electro: 'Электро',
  edm: 'EDM',
  'drum-and-bass': 'Драм-н-бейс',
  'trip-hop': 'Трип-хоп',
  psychedelic: 'Психоделика',
  hardcore: 'Хардкор',
  ska: 'Ска',
  kids: 'Детская',
  christmas: 'Рождественская',
  other: 'Другое',
};

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        'ALTER TABLE albums ADD COLUMN IF NOT EXISTS cover_thumb_key VARCHAR(500);',
        { transaction },
      );
      for (const [slug, name] of Object.entries(GENRE_NAMES_RU)) {
        // уникальность name: если русское имя уже занято другой записью, строку не трогаем
        await queryInterface.sequelize.query(
          `UPDATE genres g SET name = :name, updated_at = now()
            WHERE g.slug = :slug AND g.name <> :name
              AND NOT EXISTS (SELECT 1 FROM genres o WHERE o.name = :name AND o.id <> g.id)`,
          { replacements: { slug, name }, transaction },
        );
      }
    });
  },

  async down(queryInterface) {
    // названия жанров не откатываются (прежние английские значения не сохранялись)
    await queryInterface.sequelize.query(
      'ALTER TABLE albums DROP COLUMN IF EXISTS cover_thumb_key;',
    );
  },
};
