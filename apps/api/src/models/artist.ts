import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export type ContentSource = 'local' | 'jamendo' | 'audius' | 'deezer';

export class Artist extends Model<InferAttributes<Artist>, InferCreationAttributes<Artist>> {
  declare id: CreationOptional<number>;
  declare userId: number | null;
  declare name: string;
  declare slug: string;
  declare bio: string | null;
  declare avatarUrl: string | null;
  declare source: CreationOptional<ContentSource>;
  declare externalId: string | null;
  declare deletedAt: CreationOptional<Date | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

Artist.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: true, unique: true },
    name: { type: DataTypes.STRING(255), allowNull: false },
    slug: { type: DataTypes.STRING(255), allowNull: false, unique: true },
    bio: { type: DataTypes.TEXT, allowNull: true },
    avatarUrl: { type: DataTypes.STRING(500), allowNull: true },
    source: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'local' },
    externalId: { type: DataTypes.STRING(64), allowNull: true },
    deletedAt: DataTypes.DATE,
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  // paranoid: destroy() проставляет deleted_at (мягкое удаление), find* скрывает удалённых
  { sequelize, tableName: 'artists', underscored: true, paranoid: true },
);
