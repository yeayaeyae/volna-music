import { sequelize } from '../db/sequelize.js';
import { Album } from './album.js';
import { Artist } from './artist.js';
import { Comment } from './comment.js';
import { Follow } from './follow.js';
import { GeoHomeZone, ListenGeo, UserGeoSettings } from './geo.js';
import { Genre } from './genre.js';
import { Like } from './like.js';
import { Listen } from './listen.js';
import { Playlist } from './playlist.js';
import { PlaylistTrack } from './playlist-track.js';
import { RefreshToken } from './refresh-token.js';
import { Report } from './report.js';
import { Repost } from './repost.js';
import { SavedAlbum } from './saved-album.js';
import { SavedPlaylist } from './saved-playlist.js';
import { Track } from './track.js';
import { TrackArtist } from './track-artist.js';
import { TrackGenre } from './track-genre.js';
import { User } from './user.js';

// Схема БД создаётся только миграциями (apps/api/migrations); sync() не используется.
// Внешние ключи и ON DELETE описаны в миграциях, здесь - только связи для include.

// users
User.hasMany(RefreshToken, { foreignKey: 'userId', as: 'refreshTokens' });
RefreshToken.belongsTo(User, { foreignKey: 'userId', as: 'user' });

User.hasOne(Artist, { foreignKey: 'userId', as: 'artist' });
Artist.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// каталог
Artist.hasMany(Album, { foreignKey: 'artistId', as: 'albums' });
Album.belongsTo(Artist, { foreignKey: 'artistId', as: 'artist' });

Album.hasMany(Track, { foreignKey: 'albumId', as: 'tracks' });
Track.belongsTo(Album, { foreignKey: 'albumId', as: 'album' });

Track.belongsToMany(Artist, {
  through: TrackArtist,
  foreignKey: 'trackId',
  otherKey: 'artistId',
  as: 'artists',
});
Artist.belongsToMany(Track, {
  through: TrackArtist,
  foreignKey: 'artistId',
  otherKey: 'trackId',
  as: 'tracks',
});
Track.hasMany(TrackArtist, { foreignKey: 'trackId', as: 'trackArtists' });
Artist.hasMany(TrackArtist, { foreignKey: 'artistId', as: 'trackArtists' });
TrackArtist.belongsTo(Track, { foreignKey: 'trackId', as: 'track' });
TrackArtist.belongsTo(Artist, { foreignKey: 'artistId', as: 'artist' });

Track.belongsToMany(Genre, {
  through: TrackGenre,
  foreignKey: 'trackId',
  otherKey: 'genreId',
  as: 'genres',
});
Genre.belongsToMany(Track, {
  through: TrackGenre,
  foreignKey: 'genreId',
  otherKey: 'trackId',
  as: 'tracks',
});

// плейлисты
User.hasMany(Playlist, { foreignKey: 'ownerId', as: 'playlists' });
Playlist.belongsTo(User, { foreignKey: 'ownerId', as: 'owner' });

Playlist.hasMany(PlaylistTrack, { foreignKey: 'playlistId', as: 'items' });
PlaylistTrack.belongsTo(Playlist, { foreignKey: 'playlistId', as: 'playlist' });
Track.hasMany(PlaylistTrack, { foreignKey: 'trackId', as: 'playlistItems' });
PlaylistTrack.belongsTo(Track, { foreignKey: 'trackId', as: 'track' });

// коллекция пользователя
User.hasMany(Like, { foreignKey: 'userId', as: 'likes' });
Like.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Track.hasMany(Like, { foreignKey: 'trackId', as: 'likes' });
Like.belongsTo(Track, { foreignKey: 'trackId', as: 'track' });

User.hasMany(SavedAlbum, { foreignKey: 'userId', as: 'savedAlbums' });
SavedAlbum.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Album.hasMany(SavedAlbum, { foreignKey: 'albumId', as: 'savedBy' });
SavedAlbum.belongsTo(Album, { foreignKey: 'albumId', as: 'album' });

User.hasMany(SavedPlaylist, { foreignKey: 'userId', as: 'savedPlaylists' });
SavedPlaylist.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Playlist.hasMany(SavedPlaylist, { foreignKey: 'playlistId', as: 'savedBy' });
SavedPlaylist.belongsTo(Playlist, { foreignKey: 'playlistId', as: 'playlist' });

User.hasMany(Follow, { foreignKey: 'followerId', as: 'following' });
Follow.belongsTo(User, { foreignKey: 'followerId', as: 'follower' });
Artist.hasMany(Follow, { foreignKey: 'artistId', as: 'followers' });
Follow.belongsTo(Artist, { foreignKey: 'artistId', as: 'artist' });

User.hasMany(Listen, { foreignKey: 'userId', as: 'listens' });
Listen.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Track.hasMany(Listen, { foreignKey: 'trackId', as: 'listens' });
Listen.belongsTo(Track, { foreignKey: 'trackId', as: 'track' });

// соцфункции и модерация
User.hasMany(Comment, { foreignKey: 'userId', as: 'comments' });
Comment.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Track.hasMany(Comment, { foreignKey: 'trackId', as: 'comments' });
Comment.belongsTo(Track, { foreignKey: 'trackId', as: 'track' });

User.hasMany(Repost, { foreignKey: 'userId', as: 'reposts' });
Repost.belongsTo(User, { foreignKey: 'userId', as: 'user' });
Track.hasMany(Repost, { foreignKey: 'trackId', as: 'reposts' });
Repost.belongsTo(Track, { foreignKey: 'trackId', as: 'track' });

User.hasMany(Report, { foreignKey: 'reporterId', as: 'reports' });
Report.belongsTo(User, { foreignKey: 'reporterId', as: 'reporter' });

export {
  sequelize,
  Album,
  Artist,
  Comment,
  Follow,
  Genre,
  Like,
  Listen,
  GeoHomeZone,
  ListenGeo,
  UserGeoSettings,
  Playlist,
  PlaylistTrack,
  RefreshToken,
  Report,
  Repost,
  SavedAlbum,
  SavedPlaylist,
  Track,
  TrackArtist,
  TrackGenre,
  User,
};
