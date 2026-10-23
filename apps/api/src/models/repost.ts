import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export class Repost extends Model<InferAttributes<Repost>, InferCreationAttributes<Repost>> {
  declare userId: number;
  declare trackId: number;
  declare createdAt: CreationOptional<Date>;
}

Repost.init(
  {
    userId: { type: DataTypes.INTEGER, primaryKey: true },
    trackId: { type: DataTypes.INTEGER, primaryKey: true },
    createdAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'reposts', underscored: true, updatedAt: false },
);
