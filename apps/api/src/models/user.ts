import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export const USER_ROLES = ['listener', 'artist', 'moderator', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export class User extends Model<InferAttributes<User>, InferCreationAttributes<User>> {
  declare id: CreationOptional<number>;
  declare email: string | null;
  declare passwordHash: string | null;
  declare yandexId: string | null;
  declare displayName: string;
  declare username: string;
  declare avatarUrl: string | null;
  declare role: CreationOptional<UserRole>;
  /** Настройки оформления (тема, акцентный цвет, фон, размер шрифта, плотность). */
  declare uiSettings: CreationOptional<Record<string, unknown>>;
  declare blockedAt: CreationOptional<Date | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  /** passwordHash никогда не сериализуется (ни в API-ответы, ни в логи). */
  override toJSON<T extends object>(): T {
    const values: Record<string, unknown> = { ...this.get() };
    delete values.passwordHash;
    return values as T;
  }
}

User.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    email: { type: DataTypes.STRING(255), allowNull: true, unique: true },
    passwordHash: { type: DataTypes.STRING(255), allowNull: true },
    yandexId: { type: DataTypes.STRING(64), allowNull: true, unique: true },
    displayName: { type: DataTypes.STRING(100), allowNull: false },
    username: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    avatarUrl: { type: DataTypes.STRING(500), allowNull: true },
    role: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'listener' },
    uiSettings: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    blockedAt: { type: DataTypes.DATE, allowNull: true },
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  {
    sequelize,
    tableName: 'users',
    underscored: true,
    // хэш пароля не выбирается по умолчанию; для проверки логина: User.scope('withPassword')
    defaultScope: { attributes: { exclude: ['passwordHash'] } },
    scopes: { withPassword: {} },
  },
);
