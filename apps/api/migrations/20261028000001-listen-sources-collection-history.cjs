'use strict';

// Новые источники прослушивания: listens.source получает collection и history.
// Список продублирован в CHECK listens_source_check, поэтому меняем CHECK (как в 20261027000002-listen-sources).

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `
        ALTER TABLE listens DROP CONSTRAINT listens_source_check;
        ALTER TABLE listens ADD CONSTRAINT listens_source_check CHECK (
          source IN ('wave', 'playlist', 'album', 'artist', 'genre', 'search', 'home', 'collection', 'history')
        );
        `,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // Старый CHECK не знает collection и history: их записи переводим в home,
      // как это делал клиент до появления этих источников.
      await queryInterface.sequelize.query(
        `
        UPDATE listens
           SET source = 'home'
         WHERE source IN ('collection', 'history');
        ALTER TABLE listens DROP CONSTRAINT listens_source_check;
        ALTER TABLE listens ADD CONSTRAINT listens_source_check CHECK (
          source IN ('wave', 'playlist', 'album', 'artist', 'genre', 'search', 'home')
        );
        `,
        { transaction },
      );
    });
  },
};
