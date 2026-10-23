import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../db/sequelize.js';

export class TrackGenre extends Model<
  InferAttributes<TrackGenre>,
  InferCreationAttributes<TrackGenre>
> {
  declare trackId: number;
  declare genreId: number;
  declare createdAt: CreationOptional<Date>;
}

TrackGenre.init(
  {
    trackId: { type: DataTypes.INTEGER, primaryKey: true },
    genreId: { type: DataTypes.INTEGER, primaryKey: true },
    createdAt: DataTypes.DATE,
  },
  { sequelize, tableName: 'track_genres', underscored: true, updatedAt: false },
);
