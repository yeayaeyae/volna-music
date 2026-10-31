import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../db/sequelize.js';

// Гео-память: только центр ячейки geohash, исходных координат нет (docs/DATA_MODEL.md).
export class UserGeoSettings extends Model {
  declare userId: number;
  declare enabled: boolean;
  declare precisionLevel: 'precise' | 'approx';
  declare consentVersion: string | null;
  declare consentAt: Date | null;
}
UserGeoSettings.init(
  {
    userId: { type: DataTypes.INTEGER, primaryKey: true },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    precisionLevel: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'precise' },
    consentVersion: { type: DataTypes.STRING(32) },
    consentAt: { type: DataTypes.DATE },
  },
  { sequelize, tableName: 'user_geo_settings', underscored: true, timestamps: true },
);

export class GeoHomeZone extends Model {
  declare id: number;
  declare userId: number;
  declare geohash: string;
  declare lat: number;
  declare lng: number;
  declare radiusM: number;
}
GeoHomeZone.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    geohash: { type: DataTypes.STRING(7), allowNull: false },
    lat: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    lng: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    radiusM: { type: DataTypes.INTEGER, allowNull: false },
  },
  { sequelize, tableName: 'geo_home_zones', underscored: true, timestamps: true, updatedAt: false },
);

export class ListenGeo extends Model {
  declare listenId: number;
  declare userId: number;
  declare trackId: number;
  declare listenedAt: Date;
  declare geohash: string;
  declare lat: number;
  declare lng: number;
}
ListenGeo.init(
  {
    listenId: { type: DataTypes.INTEGER, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    trackId: { type: DataTypes.INTEGER, allowNull: false },
    listenedAt: { type: DataTypes.DATE, allowNull: false },
    geohash: { type: DataTypes.STRING(7), allowNull: false },
    lat: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    lng: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
  },
  { sequelize, tableName: 'listen_geo', underscored: true, timestamps: true, updatedAt: false },
);
