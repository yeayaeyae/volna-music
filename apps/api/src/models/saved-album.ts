import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export class SavedAlbum extends Model<
  InferAttributes<SavedAlbum>,
  InferCreationAttributes<SavedAlbum>
> {
  declare userId: number;
  declare albumId: number;
  declare createdAt: CreationOptional<Date>;
}

SavedAlbum.init(
  {
    userId: { type: DataTypes.INTEGER, primaryKey: true },
    albumId: { type: DataTypes.INTEGER, primaryKey: true },
    createdAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'saved_albums', underscored: true, updatedAt: false },
);
