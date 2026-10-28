'use strict';

// Тексты песен (караоке): одна запись на трек, исходный текст хранится как есть (LRC или plain),
// парсинг в структуру строк/слов выполняется при чтении (packages/shared/src/lyrics.ts).

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `
        CREATE TABLE track_lyrics (
          track_id   INTEGER      PRIMARY KEY REFERENCES tracks (id) ON DELETE CASCADE,
          format     VARCHAR(10)  NOT NULL,
          raw        TEXT         NOT NULL,
          source     VARCHAR(20)  NOT NULL,
          language   VARCHAR(10),
          created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
          CONSTRAINT track_lyrics_format_check CHECK (format IN ('lrc', 'plain')),
          CONSTRAINT track_lyrics_source_check CHECK (source IN ('manual', 'jamendo', 'demo')),
          CONSTRAINT track_lyrics_raw_check CHECK (
            length(btrim(raw)) > 0 AND octet_length(raw) <= 65536
          )
        );
        `,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS track_lyrics;');
  },
};
