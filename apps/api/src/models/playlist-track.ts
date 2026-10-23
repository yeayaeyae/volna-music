import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export class PlaylistTrack extends Model<
  InferAttributes<PlaylistTrack>,
  InferCreationAttributes<PlaylistTrack>
> {
  declare id: CreationOptional<number>;
  declare playlistId: number;
  declare trackId: number;
  declare position: number;
  declare addedAt: CreationOptional<Date>;
}

PlaylistTrack.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    playlistId: { type: DataTypes.INTEGER, allowNull: false },
    trackId: { type: DataTypes.INTEGER, allowNull: false },
    position: { type: DataTypes.INTEGER, allowNull: false },
    addedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'playlist_tracks', underscored: true, timestamps: false },
);
