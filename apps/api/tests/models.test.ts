import { readdirSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { QueryTypes, UniqueConstraintError } from 'sequelize';
import {
  Album,
  Artist,
  Genre,
  Like,
  Playlist,
  PlaylistTrack,
  Report,
  Track,
  TrackArtist,
  TrackGenre,
  User,
  sequelize,
} from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { migrateDown, migrateUp, migrationsDir } from './setup/migrator.js';

async function makeUser(username = 'alice', email: string | null = `${username}@example.com`) {
  return User.create({
    email,
    passwordHash: 'hash-secret',
    yandexId: null,
    displayName: username,
    username,
    avatarUrl: null,
  });
}

async function makeTrack(title = 'Песня') {
  return Track.create({
    albumId: null,
    title,
    durationSec: 180,
    trackNumber: null,
    audioKey: 'audio/1.mp3',
    originalKey: null,
    rejectReason: null,
    externalId: null,
    license: null,
    attribution: null,
    publishedAt: null,
    status: 'published',
  });
}

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('User', () => {
  it('создаётся с ролью listener по умолчанию', async () => {
    const user = await makeUser();
    expect(user.id).toBe(1);
    expect(user.role).toBe('listener');
    expect(user.blockedAt).toBeNull();
    await user.reload();
    expect(user.uiSettings).toEqual({});
  });

  it('email уникален', async () => {
    await makeUser('alice', 'same@example.com');
    await expect(makeUser('bob', 'same@example.com')).rejects.toBeInstanceOf(UniqueConstraintError);
  });

  it('БД не принимает email в верхнем регистре', async () => {
    await expect(makeUser('carol', 'Carol@Example.com')).rejects.toThrow();
  });

  it('БД не принимает пользователя без способа входа', async () => {
    await expect(
      User.create({
        email: null,
        passwordHash: null,
        yandexId: null,
        displayName: 'x',
        username: 'nobody',
        avatarUrl: null,
      }),
    ).rejects.toThrow();
  });

  it('password_hash не попадает в JSON и в выборки по умолчанию', async () => {
    const created = await makeUser();
    expect(JSON.stringify(created)).not.toContain('passwordHash');
    expect(created.toJSON()).not.toHaveProperty('passwordHash');

    const found = await User.findByPk(created.id);
    expect(found?.passwordHash).toBeUndefined();

    const withHash = await User.scope('withPassword').findByPk(created.id);
    expect(withHash?.passwordHash).toBe('hash-secret');
    expect(JSON.stringify(withHash)).not.toContain('hash-secret');
  });
});

describe('каталог', () => {
  it('связывает трек, артиста, альбом и жанр', async () => {
    const artist = await Artist.create({
      userId: null,
      name: 'Группа',
      slug: 'gruppa',
      bio: null,
      avatarUrl: null,
      externalId: null,
    });
    const album = await Album.create({
      artistId: artist.id,
      title: 'Первый альбом',
      coverKey: null,
      releaseDate: '2024-05-01',
      externalId: null,
    });
    const track = await Track.create({
      albumId: album.id,
      title: 'Hello мир',
      durationSec: 200,
      trackNumber: 1,
      audioKey: 'a.mp3',
      originalKey: null,
      rejectReason: null,
      externalId: null,
      license: null,
      attribution: null,
      publishedAt: null,
    });
    const genre = await Genre.create({ name: 'Рок', slug: 'rock' });
    await TrackArtist.create({ trackId: track.id, artistId: artist.id });
    await TrackGenre.create({ trackId: track.id, genreId: genre.id });

    const loaded = await Track.findByPk(track.id, {
      include: [
        { association: 'album', include: [{ association: 'artist' }] },
        { association: 'artists' },
        { association: 'genres' },
      ],
    });
    expect(loaded?.album?.title).toBe('Первый альбом');
    expect(loaded?.album?.artist?.slug).toBe('gruppa');
    expect(loaded?.artists?.map((a) => a.name)).toEqual(['Группа']);
    expect(loaded?.genres?.map((g) => g.slug)).toEqual(['rock']);
    expect(loaded?.status).toBe('processing');
  });

  it('мягко удаляет артиста и не даёт физически удалить артиста с альбомами', async () => {
    const artist = await Artist.create({
      userId: null,
      name: 'A',
      slug: 'a',
      bio: null,
      avatarUrl: null,
      externalId: null,
    });
    await Album.create({
      artistId: artist.id,
      title: 'T',
      coverKey: null,
      releaseDate: null,
      externalId: null,
    });
    await artist.destroy();
    expect(await Artist.findByPk(artist.id)).toBeNull();
    expect(await Artist.findByPk(artist.id, { paranoid: false })).not.toBeNull();
    await expect(artist.destroy({ force: true })).rejects.toThrow();
  });

  it('альбом удаляется, а трек остаётся без альбома (SET NULL)', async () => {
    const artist = await Artist.create({
      userId: null,
      name: 'A',
      slug: 'a',
      bio: null,
      avatarUrl: null,
      externalId: null,
    });
    const album = await Album.create({
      artistId: artist.id,
      title: 'T',
      coverKey: null,
      releaseDate: null,
      externalId: null,
    });
    const track = await Track.create({
      albumId: album.id,
      title: 'x',
      durationSec: null,
      trackNumber: null,
      audioKey: null,
      originalKey: null,
      rejectReason: null,
      externalId: null,
      license: null,
      attribution: null,
      publishedAt: null,
    });
    await album.destroy();
    await track.reload();
    expect(track.albumId).toBeNull();
  });

  it('опубликованный трек без аудио отклоняется CHECK-ограничением', async () => {
    await expect(
      Track.create({
        albumId: null,
        title: 'x',
        durationSec: null,
        trackNumber: null,
        audioKey: null,
        originalKey: null,
        rejectReason: null,
        externalId: null,
        license: null,
        attribution: null,
        publishedAt: null,
        status: 'published',
      }),
    ).rejects.toThrow();
  });

  it('атомарно увеличивает play_count', async () => {
    const track = await makeTrack();
    await Promise.all(Array.from({ length: 20 }, () => Track.incrementPlayCount(track.id)));
    await track.reload();
    expect(track.playCount).toBe(20);
  });

  it('полнотекстовый и trigram-поиск по названию', async () => {
    await makeTrack('Любимые песни');
    await makeTrack('Another Song');

    const fts = await sequelize.query<{ title: string }>(
      `SELECT title FROM tracks WHERE search_vector @@ plainto_tsquery('russian', :q)`,
      { replacements: { q: 'песня' }, type: QueryTypes.SELECT },
    );
    expect(fts.map((r) => r.title)).toEqual(['Любимые песни']);

    const trgm = await sequelize.query<{ title: string }>(
      `SELECT title FROM tracks WHERE title % :q`,
      { replacements: { q: 'Любимые песн' }, type: QueryTypes.SELECT },
    );
    expect(trgm.map((r) => r.title)).toEqual(['Любимые песни']);
  });
});

describe('лайки и каскады', () => {
  it('повторный лайк той же пары падает', async () => {
    const user = await makeUser();
    const track = await makeTrack();
    await Like.create({ userId: user.id, trackId: track.id });
    await expect(Like.create({ userId: user.id, trackId: track.id })).rejects.toBeInstanceOf(
      UniqueConstraintError,
    );
  });

  it('значение лайка ограничено 1 / -1', async () => {
    const user = await makeUser();
    const track = await makeTrack();
    // обходим тип, чтобы проверить именно ограничение БД
    await expect(
      Like.create({ userId: user.id, trackId: track.id, value: 5 as unknown as 1 }),
    ).rejects.toThrow();
    await expect(
      Like.create({ userId: user.id, trackId: track.id, value: -1 }),
    ).resolves.toBeDefined();
  });

  it('лайк несуществующего трека нарушает внешний ключ', async () => {
    const user = await makeUser();
    await expect(Like.create({ userId: user.id, trackId: 9999 })).rejects.toThrow();
  });

  it('удаление пользователя каскадно удаляет его лайки и плейлисты', async () => {
    const user = await makeUser();
    const track = await makeTrack();
    await Like.create({ userId: user.id, trackId: track.id });
    const playlist = await Playlist.create({
      ownerId: user.id,
      title: 'Мой плейлист',
      description: null,
      coverKey: null,
    });
    await PlaylistTrack.create({ playlistId: playlist.id, trackId: track.id, position: 0 });

    await user.destroy();
    expect(await Like.count()).toBe(0);
    expect(await Playlist.count()).toBe(0);
    expect(await PlaylistTrack.count()).toBe(0);
    expect(await Track.count()).toBe(1);
  });
});

describe('плейлисты', () => {
  it('позиция в плейлисте уникальна, но допускает перестановку в транзакции', async () => {
    const user = await makeUser();
    const t1 = await makeTrack('one');
    const t2 = await makeTrack('two');
    const playlist = await Playlist.create({
      ownerId: user.id,
      title: 'P',
      description: null,
      coverKey: null,
    });
    const a = await PlaylistTrack.create({ playlistId: playlist.id, trackId: t1.id, position: 0 });
    const b = await PlaylistTrack.create({ playlistId: playlist.id, trackId: t2.id, position: 1 });

    await expect(
      PlaylistTrack.create({
        playlistId: playlist.id,
        trackId: (await makeTrack('three')).id,
        position: 1,
      }),
    ).rejects.toThrow();

    await sequelize.transaction(async (transaction) => {
      await a.update({ position: 1 }, { transaction });
      await b.update({ position: 0 }, { transaction });
    });
    const order = await PlaylistTrack.findAll({
      where: { playlistId: playlist.id },
      order: [['position', 'ASC']],
    });
    expect(order.map((r) => r.trackId)).toEqual([t2.id, t1.id]);
  });
});

describe('жалобы', () => {
  it('отклоняет неизвестный target_type', async () => {
    const user = await makeUser();
    await expect(
      Report.create({
        reporterId: user.id,
        targetType: 'nope' as unknown as 'track',
        targetId: 1,
        reason: 'x',
      }),
    ).rejects.toThrow();
  });
});

describe('миграции', () => {
  // последним: откатывает схему и накатывает заново, проверяя рабочие down
  it('откатываются полностью (down) и применяются заново', async () => {
    await sequelize.close();
    const url = process.env.DATABASE_URL!;
    const expected = readdirSync(migrationsDir).filter((f) => f.endsWith('.cjs')).length;
    const reverted = await migrateDown(url);
    // схему возвращаем в любом случае, чтобы упавшая проверка не ломала остальные файлы тестов
    const applied = await migrateUp(url);
    expect(reverted).toHaveLength(expected);
    expect(applied).toHaveLength(expected);
  });
});
