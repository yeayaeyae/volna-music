import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type NonAttribute,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';
import type { Album } from './album.js';
import type { Artist, ContentSource } from './artist.js';
import type { Genre } from './genre.js';

export const TRACK_STATUSES = [
  'processing',
  'pending_moderation',
  'published',
  'rejected',
] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

// Колонка tracks.search_vector (generated tsvector) в модель намеренно не включена:
// она вычисляется БД из title, не пишется приложением и используется только в сыром SQL поиска.
export class Track extends Model<InferAttributes<Track>, InferCreationAttributes<Track>> {
  declare id: CreationOptional<number>;
  declare albumId: number | null;
  declare title: string;
  declare durationSec: number | null;
  declare trackNumber: number | null;
  declare audioKey: string | null;
  declare originalKey: string | null;
  /** внешний URL аудио (Jamendo без копирования); при наличии audioKey приоритет у файла */
  declare audioUrl: CreationOptional<string | null>;
  declare status: CreationOptional<TrackStatus>;
  declare rejectReason: string | null;
  declare source: CreationOptional<ContentSource>;
  declare externalId: string | null;
  declare license: string | null;
  declare attribution: string | null;
  declare playCount: CreationOptional<number>;
  declare publishedAt: Date | null;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  // подгружаются через include
  declare album?: NonAttribute<Album>;
  declare artists?: NonAttribute<Artist[]>;
  declare genres?: NonAttribute<Genre[]>;

  /**
   * Атомарный `UPDATE tracks SET play_count = play_count + 1`
   * (без read-modify-write, безопасно при параллельных прослушиваниях).
   */
  static async incrementPlayCount(trackId: number, by = 1): Promise<void> {
    await Track.increment('playCount', { by, where: { id: trackId } });
  }
}

Track.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    albumId: { type: DataTypes.INTEGER, allowNull: true },
    title: { type: DataTypes.STRING(255), allowNull: false },
    durationSec: { type: DataTypes.INTEGER, allowNull: true },
    trackNumber: { type: DataTypes.SMALLINT, allowNull: true },
    audioKey: { type: DataTypes.STRING(500), allowNull: true },
    originalKey: { type: DataTypes.STRING(500), allowNull: true },
    audioUrl: { type: DataTypes.STRING(1000), allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'processing' },
    rejectReason: { type: DataTypes.TEXT, allowNull: true },
    source: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'local' },
    externalId: { type: DataTypes.STRING(64), allowNull: true },
    license: { type: DataTypes.STRING(100), allowNull: true },
    attribution: { type: DataTypes.TEXT, allowNull: true },
    playCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    publishedAt: { type: DataTypes.DATE, allowNull: true },
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'tracks', underscored: true },
);
