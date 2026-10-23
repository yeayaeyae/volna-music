import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export class SavedPlaylist extends Model<
  InferAttributes<SavedPlaylist>,
  InferCreationAttributes<SavedPlaylist>
> {
  declare userId: number;
  declare playlistId: number;
  declare createdAt: CreationOptional<Date>;
}

SavedPlaylist.init(
  {
    userId: { type: DataTypes.INTEGER, primaryKey: true },
    playlistId: { type: DataTypes.INTEGER, primaryKey: true },
    createdAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'saved_playlists', underscored: true, updatedAt: false },
);
