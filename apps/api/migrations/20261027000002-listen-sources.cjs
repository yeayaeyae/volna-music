'use strict';

// Новые источники прослушивания: listens.source получает artist, genre, home.
// Список продублирован в CHECK listens_source_check (миграция 20261023000003-library), поэтому меняем CHECK.

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `
        ALTER TABLE listens DROP CONSTRAINT listens_source_check;
        ALTER TABLE listens ADD CONSTRAINT listens_source_check CHECK (
          source IN ('wave', 'playlist', 'album', 'artist', 'genre', 'search', 'home')
        );
        `,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // Старый CHECK не знает новых источников: их записи переводим в ближайшие старые
      // (artist -> album, genre и home -> search), как это делал клиент до расширения списка.
      await queryInterface.sequelize.query(
        `
        UPDATE listens
           SET source = CASE WHEN source = 'artist' THEN 'album' ELSE 'search' END
         WHERE source IN ('artist', 'genre', 'home');
        ALTER TABLE listens DROP CONSTRAINT listens_source_check;
        ALTER TABLE listens ADD CONSTRAINT listens_source_check CHECK (
          source IN ('wave', 'playlist', 'album', 'search')
        );
        `,
        { transaction },
      );
    });
  },
};
