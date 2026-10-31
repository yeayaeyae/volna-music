'use strict';

// Источник Audius: CHECK по source у artists/albums/tracks получает 'audius';
// albums.cover_url_external / cover_thumb_url_external - внешние URL обложки (файлы не копируются);
// tracks.source_url - ссылка на трек на внешней площадке (audius.co).
const TABLES = ['artists', 'albums', 'tracks'];

module.exports = {
  async up(queryInterface) {
    for (const table of TABLES) {
      await queryInterface.sequelize.query(`
        ALTER TABLE ${table} DROP CONSTRAINT ${table}_source_check;
        ALTER TABLE ${table} ADD CONSTRAINT ${table}_source_check
          CHECK (source IN ('local', 'jamendo', 'audius'));
      `);
    }
    await queryInterface.sequelize.query(`
      ALTER TABLE albums ADD COLUMN cover_url_external VARCHAR(1000);
      ALTER TABLE albums ADD COLUMN cover_thumb_url_external VARCHAR(1000);
      ALTER TABLE tracks ADD COLUMN source_url VARCHAR(1000);
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE tracks DROP COLUMN source_url;
      ALTER TABLE albums DROP COLUMN cover_thumb_url_external;
      ALTER TABLE albums DROP COLUMN cover_url_external;
    `);
    for (const table of TABLES) {
      await queryInterface.sequelize.query(`
        DELETE FROM ${table} WHERE source = 'audius';
        ALTER TABLE ${table} DROP CONSTRAINT ${table}_source_check;
        ALTER TABLE ${table} ADD CONSTRAINT ${table}_source_check CHECK (source IN ('local', 'jamendo'));
      `);
    }
  },
};
