import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export type ReportTargetType = 'track' | 'comment' | 'user' | 'artist' | 'album' | 'playlist';
export type ReportStatus = 'open' | 'resolved' | 'dismissed';

export class Report extends Model<InferAttributes<Report>, InferCreationAttributes<Report>> {
  declare id: CreationOptional<number>;
  declare reporterId: number;
  declare targetType: ReportTargetType;
  declare targetId: number;
  declare reason: string;
  declare status: CreationOptional<ReportStatus>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

Report.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    reporterId: { type: DataTypes.INTEGER, allowNull: false },
    targetType: { type: DataTypes.STRING(20), allowNull: false },
    targetId: { type: DataTypes.INTEGER, allowNull: false },
    reason: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'open' },
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'reports', underscored: true },
);
