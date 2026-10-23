import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export type TrackArtistRole = 'main' | 'feat';

export class TrackArtist extends Model<
  InferAttributes<TrackArtist>,
  InferCreationAttributes<TrackArtist>
> {
  declare trackId: number;
  declare artistId: number;
  declare role: CreationOptional<TrackArtistRole>;
  declare createdAt: CreationOptional<Date>;
}

TrackArtist.init(
  {
    trackId: { type: DataTypes.INTEGER, primaryKey: true },
    artistId: { type: DataTypes.INTEGER, primaryKey: true },
    role: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'main' },
    createdAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'track_artists', underscored: true, updatedAt: false },
);
