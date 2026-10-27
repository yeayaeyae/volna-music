import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export type ListenSource = 'wave' | 'playlist' | 'album' | 'artist' | 'genre' | 'search' | 'home' | 'collection' | 'history';

export class Listen extends Model<InferAttributes<Listen>, InferCreationAttributes<Listen>> {
  declare id: CreationOptional<number>;
  declare userId: number;
  declare trackId: number;
  declare listenedAt: CreationOptional<Date>;
  declare secondsPlayed: CreationOptional<number>;
  declare source: CreationOptional<ListenSource>;
}

Listen.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    trackId: { type: DataTypes.INTEGER, allowNull: false },
    listenedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    secondsPlayed: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    source: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'search' },
  },
  { sequelize, tableName: 'listens', underscored: true, timestamps: false },
);
