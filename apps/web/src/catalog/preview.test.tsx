import { fireEvent, render, screen } from '@testing-library/react';
import type { TrackDto } from '@volna/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { LicenseLine } from '../components/catalog/LicenseLine';
import { ListenFullMenu, PreviewBadge } from '../components/catalog/PreviewBadge';
import { TrackRow } from '../components/catalog/TrackRow';
import { makeTrackDto } from '../test/helpers';
import { createCatalogWaveSource } from '../wave/catalogWave';
import { toRemoteTrack } from './playerTrack';
import {
  isPreviewTrack,
  listenItems,
  resetPreviewToastForTests,
  takePreviewToast,
  withoutPreviews,
  type PreviewFields,
} from './preview';

const links = { yandex: 'https://music.yandex.ru/x', vk: 'https://vk.com/x' };
const previewDto = (id: number) =>
  ({
    ...makeTrackDto(id, { durationSec: 211 }),
    source: 'deezer',
    isPreview: true,
    previewSeconds: 30,
    sourceUrl: 'https://deezer.com/track/1',
    listenLinks: links,
  }) as unknown as TrackDto & PreviewFields;

describe('превью Deezer', () => {
  beforeEach(() => resetPreviewToastForTests());

  it('toRemoteTrack: длительность 30 с, isPreview и listenLinks', () => {
    const t = toRemoteTrack(previewDto(1), 'search');
    expect(t.durationSec).toBe(30);
    expect(t.remote).toMatchObject({ isPreview: true, listenLinks: links });
  });

  it('обычный трек не помечается превью', () => {
    const t = toRemoteTrack(makeTrackDto(2), 'search');
    expect(t.durationSec).toBe(102);
    expect(t.remote?.isPreview).toBeUndefined();
  });

  it('listenItems: только сервисы с ссылкой, в заданном порядке', () => {
    expect(listenItems(links).map((i) => i.label)).toEqual(['Яндекс Музыка', 'VK']);
    expect(listenItems(undefined)).toEqual([]);
  });

  it('тост про превью один раз за сессию', () => {
    expect(takePreviewToast()).toBe(true);
    expect(takePreviewToast()).toBe(false);
  });

  it('withoutPreviews убирает превью', () => {
    expect(withoutPreviews([previewDto(1), makeTrackDto(2)]).map((t) => t.id)).toEqual([2]);
    expect(isPreviewTrack(previewDto(1))).toBe(true);
  });

  it('LicenseLine: «Превью: Deezer» ссылкой на sourceUrl', () => {
    render(
      <LicenseLine artist="А" license={undefined} source="deezer" sourceUrl="https://d.com/1" />,
    );
    const a = screen.getByRole('link', { name: 'Превью: Deezer' });
    expect(a).toHaveAttribute('href', 'https://d.com/1');
    expect(a.getAttribute('rel')).toContain('noopener');
  });

  it('меню «Слушать полностью»: ссылки в новой вкладке', () => {
    render(<ListenFullMenu links={links} />);
    fireEvent.click(screen.getByRole('button', { name: 'Слушать полностью' }));
    const a = screen.getByRole('link', { name: 'Яндекс Музыка' });
    expect(a).toHaveAttribute('target', '_blank');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'Spotify' })).not.toBeInTheDocument();
  });

  it('без ссылок меню не рисуется; бейдж и строка списка', () => {
    const { container } = render(<ListenFullMenu links={undefined} />);
    expect(container).toBeEmptyDOMElement();
    render(<PreviewBadge />);
    expect(screen.getByText('Превью')).toBeInTheDocument();
  });

  it('TrackRow показывает бейдж только у превью', () => {
    const props = {
      title: 'T',
      artistText: 'A',
      subtitle: 'A',
      isCurrent: false,
      isPlaying: false,
      onPlay: () => {},
    };
    const { rerender } = render(
      <ul>
        <TrackRow {...props} preview />
      </ul>,
    );
    expect(screen.getByText('Превью')).toBeInTheDocument();
    rerender(
      <ul>
        <TrackRow {...props} />
      </ul>,
    );
    expect(screen.queryByText('Превью')).not.toBeInTheDocument();
  });

  it('«Моя волна» не берёт превью', async () => {
    const all = [previewDto(1), makeTrackDto(2), previewDto(3)] as TrackDto[];
    const src = createCatalogWaveSource(async (_s, page, limit) => ({
      items: all.slice((page - 1) * limit, page * limit),
      meta: { page, limit, total: all.length },
    }));
    const out = await src.load(10);
    expect(out.map((t) => t.id)).toEqual([2]);
  });
});
