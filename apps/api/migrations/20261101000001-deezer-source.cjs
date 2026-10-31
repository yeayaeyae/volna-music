'use strict';

// Источник Deezer (превью 30 с): CHECK по source у artists/albums/tracks получает 'deezer'.
const TABLES = ['artists', 'albums', 'tracks'];

module.exports = {
  async up(queryInterface) {
    for (const table of TABLES) {
      await queryInterface.sequelize.query(`
        ALTER TABLE ${table} DROP CONSTRAINT ${table}_source_check;
        ALTER TABLE ${table} ADD CONSTRAINT ${table}_source_check
          CHECK (source IN ('local', 'jamendo', 'audius', 'deezer'));
      `);
    }
  },

  async down(queryInterface) {
    for (const table of TABLES) {
      await queryInterface.sequelize.query(`
        DELETE FROM ${table} WHERE source = 'deezer';
        ALTER TABLE ${table} DROP CONSTRAINT ${table}_source_check;
        ALTER TABLE ${table} ADD CONSTRAINT ${table}_source_check
          CHECK (source IN ('local', 'jamendo', 'audius'));
      `);
    }
  },
};
