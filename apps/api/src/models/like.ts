import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

/** 1 - лайк, -1 - дизлайк (для «Моей волны»). */
export type LikeValue = 1 | -1;

export class Like extends Model<InferAttributes<Like>, InferCreationAttributes<Like>> {
  declare userId: number;
  declare trackId: number;
  declare value: CreationOptional<LikeValue>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

Like.init(
  {
    userId: { type: DataTypes.INTEGER, primaryKey: true },
    trackId: { type: DataTypes.INTEGER, primaryKey: true },
    value: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 1 },
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'likes', underscored: true },
);
