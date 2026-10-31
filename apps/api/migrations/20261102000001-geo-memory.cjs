'use strict';

// Гео-память (docs/DATA_MODEL.md, раздел «Саундтрек»). Без PostGIS: geohash + varchar_pattern_ops.
// Исходные координаты не хранятся: listen_geo содержит только центр ячейки geohash 6/7.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE user_geo_settings (
        user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        enabled boolean NOT NULL DEFAULT false,
        precision_level varchar(8) NOT NULL DEFAULT 'precise' CHECK (precision_level IN ('precise', 'approx')),
        consent_version varchar(32),
        consent_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT user_geo_settings_consent_check
          CHECK (enabled = false OR (consent_version IS NOT NULL AND consent_at IS NOT NULL))
      );
      CREATE TABLE geo_home_zones (
        id serial PRIMARY KEY,
        user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        geohash varchar(7) NOT NULL,
        lat numeric(9,6) NOT NULL,
        lng numeric(9,6) NOT NULL,
        radius_m integer NOT NULL CHECK (radius_m BETWEEN 200 AND 1000),
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX geo_home_zones_user_idx ON geo_home_zones (user_id);
      CREATE TABLE listen_geo (
        listen_id integer PRIMARY KEY REFERENCES listens(id) ON DELETE CASCADE,
        user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        track_id integer NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        listened_at timestamptz NOT NULL,
        geohash varchar(7) NOT NULL CHECK (length(geohash) IN (6, 7)),
        lat numeric(9,6) NOT NULL,
        lng numeric(9,6) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX listen_geo_user_geohash_idx ON listen_geo (user_id, geohash varchar_pattern_ops, track_id);
      CREATE INDEX listen_geo_user_time_idx ON listen_geo (user_id, listened_at DESC);
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP TABLE IF EXISTS listen_geo;
      DROP TABLE IF EXISTS geo_home_zones;
      DROP TABLE IF EXISTS user_geo_settings;
    `);
  },
};
