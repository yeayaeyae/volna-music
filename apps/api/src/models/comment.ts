import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export type CommentStatus = 'visible' | 'hidden';

export class Comment extends Model<InferAttributes<Comment>, InferCreationAttributes<Comment>> {
  declare id: CreationOptional<number>;
  declare userId: number;
  declare trackId: number;
  declare body: string;
  /** Момент трека, к которому относится комментарий (как в SoundCloud). */
  declare timestampSec: number | null;
  declare status: CreationOptional<CommentStatus>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

Comment.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    trackId: { type: DataTypes.INTEGER, allowNull: false },
    body: { type: DataTypes.STRING(2000), allowNull: false },
    timestampSec: { type: DataTypes.INTEGER, allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'visible' },
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'comments', underscored: true },
);
