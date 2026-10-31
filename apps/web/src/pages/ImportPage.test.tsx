import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { usePlayerStore } from '../player/playerStore';
import { fail, makeTrackDto, mockFetch, ok, setAuthed, setGuest } from '../test/helpers';

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const health = () => ok({ status: 'ok', db: 'up', storage: 'up', uptimeSec: 1 });
const config = () => ok({ yandexEnabled: false, spotifyImportEnabled: false });

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation((() =>
    Promise.resolve()) as never);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  usePlayerStore.setState({ queue: [], index: -1, isPlaying: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('/import', () => {
  it('гость видит экран входа с кнопкой «Войти», мастера нет', async () => {
    setGuest();
    mockFetch({ 'GET /api/health': health });
    renderAt('/import');
    expect(
      await screen.findByRole('heading', { name: /Перенос музыки: нужен вход/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Войти' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('tab', { name: 'Текст' })).not.toBeInTheDocument();
  });

  it('шаги: aria-current, вкладки источника, инструкции открываются в новой вкладке', async () => {
    setAuthed();
    mockFetch({ 'GET /api/health': health, 'GET /api/config': config });
    renderAt('/import');
    const steps = await screen.findByRole('list', { name: 'Шаги переноса' });
    expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent('Источник');
    expect(screen.getByRole('tab', { name: 'Ссылка' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText(/Ссылки Spotify пока недоступны/)).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Ссылка' }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Текст' })).toHaveAttribute('aria-selected', 'true');
    for (const a of screen.getAllByRole('link', { name: /TuneMyMusic|Exportify/ })) {
      expect(a).toHaveAttribute('target', '_blank');
      expect(a.getAttribute('rel')).toContain('noopener');
    }
  });

  it('текст → сопоставление (три группы, «новое») → плейлист → итог', async () => {
    setAuthed();
    const found = makeTrackDto(1, { title: 'Найденный' });
    const fresh = makeTrackDto(2, { title: 'Свежий' });
    const cand = makeTrackDto(3, { title: 'Похожий' });
    const api = mockFetch({
      'GET /api/health': health,
      'GET /api/config': config,
      'POST /api/import/parse': () =>
        ok({ items: [1, 2, 3, 4].map((n) => ({ artist: 'Группа', title: `Песня ${n}` })) }),
      'POST /api/import/match': () =>
        ok([
          { index: 0, status: 'matched', score: 0.9, track: found },
          { index: 1, status: 'matched', score: 0.9, track: fresh, source: 'audius-new' },
          { index: 2, status: 'ambiguous', score: 0.7, candidates: [cand] },
          { index: 3, status: 'missing', score: 0 },
        ]),
      'POST /api/import/apply': () => ok({ playlistId: 31, added: 3, skipped: 0 }),
    });
    renderAt('/import');
    fireEvent.click(await screen.findByRole('tab', { name: 'Текст' }));
    fireEvent.change(screen.getByLabelText('Список треков'), {
      target: { value: 'Группа — Песня 1\nГруппа — Песня 2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Продолжить' }));

    const lookup = await screen.findByRole('checkbox', { name: 'Искать недостающее в Audius' });
    expect(lookup).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Найти в каталоге' }));

    expect(await screen.findByRole('heading', { name: 'Найдено: 2' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Похоже: 1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Не найдено: 1' })).toBeInTheDocument();
    expect(screen.getByText('новое')).toBeInTheDocument();
    const matchCall = api.calls.find((c) => c.path === '/api/import/match')!;
    expect(matchCall.body).toMatchObject({ lookupExternal: true });

    // «Прослушать» запускает существующий плеер
    fireEvent.click(screen.getByRole('button', { name: /Прослушать: Найденный/ }));
    expect(usePlayerStore.getState().queue[0]?.id).toBe('remote:1');

    // выбираем кандидата из «Похоже»
    fireEvent.click(screen.getByRole('radio', { name: /Похожий/ }));
    fireEvent.click(screen.getByRole('button', { name: /Далее: 3 трека/ }));

    expect(await screen.findByRole('radio', { name: 'Создать плейлист' })).toBeChecked();
    fireEvent.change(screen.getByLabelText('Название плейлиста'), {
      target: { value: 'Мой импорт' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Перенести' }));

    expect(await screen.findByText('Добавлено 3, пропущено 0')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Открыть плейлист' })).toHaveAttribute(
      'href',
      '/playlist/31',
    );
    const apply = api.calls.find((c) => c.path === '/api/import/apply')!;
    expect(apply.body).toEqual({
      target: 'playlist',
      playlistName: 'Мой импорт',
      isPublic: false,
      trackIds: [1, 2, 3],
    });
  });

  it('ссылка: ошибка SOURCE_NOT_FOUND показывается понятным текстом', async () => {
    setAuthed();
    mockFetch({
      'GET /api/health': health,
      'GET /api/config': config,
      'POST /api/import/link': () => fail(422, 'SOURCE_NOT_FOUND', 'нет'),
    });
    renderAt('/import');
    fireEvent.change(await screen.findByLabelText('Ссылка на плейлист или альбом'), {
      target: { value: 'https://www.deezer.com/playlist/1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить список' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/не найден или закрыт/);
  });

  it('«Нравится»: apply без имени, итог со ссылкой на коллекцию', async () => {
    setAuthed();
    const api = mockFetch({
      'GET /api/health': health,
      'GET /api/config': config,
      'POST /api/import/link': () =>
        ok({ name: 'Из Deezer', items: [{ artist: 'A', title: 'B' }] }, { source: 'deezer' }),
      'POST /api/import/match': () =>
        ok([{ index: 0, status: 'matched', score: 1, track: makeTrackDto(5) }]),
      'POST /api/import/apply': () => ok({ added: 1, skipped: 2 }),
    });
    renderAt('/import');
    fireEvent.change(await screen.findByLabelText('Ссылка на плейлист или альбом'), {
      target: { value: 'https://www.deezer.com/playlist/1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить список' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Найти в каталоге' }));
    fireEvent.click(await screen.findByRole('button', { name: /Далее: 1 трек/ }));
    expect(screen.getByLabelText('Название плейлиста')).toHaveValue('Из Deezer');
    fireEvent.click(screen.getByRole('radio', { name: 'Добавить в «Нравится»' }));
    fireEvent.click(screen.getByRole('button', { name: 'Перенести' }));
    await waitFor(() => expect(screen.getByText('Добавлено 1, пропущено 2')).toBeInTheDocument());
    expect(api.calls.find((c) => c.path === '/api/import/apply')!.body).toEqual({
      target: 'likes',
      isPublic: false,
      trackIds: [5],
    });
  });
});
