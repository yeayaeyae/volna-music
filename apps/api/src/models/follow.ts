import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

/** Подписка пользователя на артиста. */
export class Follow extends Model<InferAttributes<Follow>, InferCreationAttributes<Follow>> {
  declare followerId: number;
  declare artistId: number;
  declare createdAt: CreationOptional<Date>;
}

Follow.init(
  {
    followerId: { type: DataTypes.INTEGER, primaryKey: true },
    artistId: { type: DataTypes.INTEGER, primaryKey: true },
    createdAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'follows', underscored: true, updatedAt: false },
);
