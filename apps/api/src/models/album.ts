import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type NonAttribute,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';
import type { Artist, ContentSource } from './artist.js';

export type AlbumType = 'album' | 'single' | 'ep';

export class Album extends Model<InferAttributes<Album>, InferCreationAttributes<Album>> {
  declare id: CreationOptional<number>;
  declare artistId: number;
  declare title: string;
  declare coverKey: string | null;
  /** превью обложки (~200 px) в бакете covers */
  declare coverThumbKey: CreationOptional<string | null>;
  /** DATE (YYYY-MM-DD) */
  declare releaseDate: string | null;
  declare type: CreationOptional<AlbumType>;
  declare source: CreationOptional<ContentSource>;
  declare externalId: string | null;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  declare artist?: NonAttribute<Artist>;
}

Album.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    artistId: { type: DataTypes.INTEGER, allowNull: false },
    title: { type: DataTypes.STRING(255), allowNull: false },
    coverKey: { type: DataTypes.STRING(500), allowNull: true },
    coverThumbKey: { type: DataTypes.STRING(500), allowNull: true },
    releaseDate: { type: DataTypes.DATEONLY, allowNull: true },
    type: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'album' },
    source: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'local' },
    externalId: { type: DataTypes.STRING(64), allowNull: true },
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'albums', underscored: true },
);
