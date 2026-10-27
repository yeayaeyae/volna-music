'use strict';

// Внешний URL аудио (импорт Jamendo без копирования файлов): tracks.audio_url.
// Опубликованный трек теперь обязан иметь audio_key (файл в нашем хранилище) ИЛИ audio_url (внешний источник).

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `
        ALTER TABLE tracks ADD COLUMN audio_url VARCHAR(1000);
        ALTER TABLE tracks DROP CONSTRAINT tracks_published_audio_check;
        ALTER TABLE tracks ADD CONSTRAINT tracks_published_audio_check CHECK (
          status <> 'published' OR audio_key IS NOT NULL OR audio_url IS NOT NULL
        );
        `,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // Треки, у которых аудио было только по внешней ссылке, нельзя оставить опубликованными
      // при прежнем ограничении: снимаем их с публикации с пометкой причины.
      await queryInterface.sequelize.query(
        `
        UPDATE tracks
           SET status = 'rejected',
               reject_reason = 'Откат миграции: внешний audio_url удалён'
         WHERE status = 'published' AND audio_key IS NULL;
        ALTER TABLE tracks DROP CONSTRAINT tracks_published_audio_check;
        ALTER TABLE tracks DROP COLUMN audio_url;
        ALTER TABLE tracks ADD CONSTRAINT tracks_published_audio_check CHECK (
          status <> 'published' OR audio_key IS NOT NULL
        );
        `,
        { transaction },
      );
    });
  },
};
