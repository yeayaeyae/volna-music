import type { LyricsLine, ParsedLyrics } from '@volna/shared';
import { LocateFixed } from 'lucide-react';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { useCoverColor } from '../../lib/dominantColor';
import {
  findLineIndex,
  findWordIndex,
  isShortPause,
  LINE_LEAD_MS,
  wordProgress,
} from '../../lyrics/timing';
import { getAudio, usePlayerStore } from '../../player/playerStore';

/** После ручной прокрутки автоскролл молчит столько времени, потом возвращается к текущей строке. */
export const MANUAL_SCROLL_HOLD_MS = 4000;

type LineState = 'past' | 'current' | 'future';

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Tab']);

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Панель «Текст песни» (караоке). `lyrics === null` - текст ещё загружается.
 * Фон берётся из доминирующего цвета обложки. Для LRC строки подсвечиваются по `audio.currentTime`,
 * для plain показывается прокручиваемый текст без подсветки.
 */
export function LyricsPanel({
  lyrics,
  coverUrl,
}: {
  lyrics: ParsedLyrics | null;
  coverUrl?: string | undefined;
}) {
  const headingId = useId();
  const color = useCoverColor(coverUrl);
  const style = { '--lyrics-c': color ?? 'var(--accent)' } as CSSProperties;
  return (
    <section className="lyrics" aria-labelledby={headingId} style={style}>
      <h2 id={headingId} className="visually-hidden">
        Текст песни
      </h2>
      {lyrics === null ? (
        <p className="lyrics__status">Загружаем текст…</p>
      ) : lyrics.format === 'plain' ? (
        <PlainLyrics lines={lyrics.lines} />
      ) : (
        <SyncedLyrics lines={lyrics.lines} />
      )}
    </section>
  );
}

// ───────── plain: текст без таймкодов ─────────

function toStanzas(lines: readonly LyricsLine[]): string[][] {
  const stanzas: string[][] = [[]];
  for (const line of lines) {
    const last = stanzas[stanzas.length - 1]!;
    if (line.text === '') {
      if (last.length > 0) stanzas.push([]);
    } else {
      last.push(line.text);
    }
  }
  return stanzas.filter((s) => s.length > 0);
}

function PlainLyrics({ lines }: { lines: readonly LyricsLine[] }) {
  const stanzas = useMemo(() => toStanzas(lines), [lines]);
  return (
    <>
      <p className="lyrics__note">Текст без синхронизации</p>
      {/* прокручиваемая область доступна с клавиатуры (стрелки, PageUp/PageDown) */}
      <div className="lyrics__scroll lyrics__scroll--plain" tabIndex={0}>
        {stanzas.map((stanza, i) => (
          <p key={i} className="lyrics__stanza">
            {stanza.map((text, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {text}
              </Fragment>
            ))}
          </p>
        ))}
      </div>
    </>
  );
}

// ───────── lrc: подсветка по времени ─────────

const LyricItem = memo(function LyricItem({
  line,
  index,
  state,
  register,
  onSeek,
}: {
  line: LyricsLine;
  index: number;
  state: LineState;
  register: (index: number, el: HTMLLIElement | null) => void;
  onSeek: (line: LyricsLine) => void;
}) {
  const ref = useCallback((el: HTMLLIElement | null) => register(index, el), [register, index]);

  if (line.text === '') {
    // пауза: декоративные ноты, скринридеру не нужны и в Tab-порядок не входят
    return (
      <li ref={ref} className="lyrics__item lyrics__item--pause" data-state={state} aria-hidden="true">
        <span className="lyrics__notes">
          <span>♪</span> <span>♪</span> <span>♪</span>
        </span>
      </li>
    );
  }
  return (
    <li ref={ref} className="lyrics__item" data-state={state}>
      <button
        type="button"
        className="lyrics__line"
        aria-label={line.text}
        aria-current={state === 'current' ? 'true' : undefined}
        onClick={() => onSeek(line)}
      >
        {line.words
          ? line.words.map((w, i) => (
              <span key={i} className="lyrics__word" data-word="">
                {w.text}
              </span>
            ))
          : line.text}
      </button>
    </li>
  );
});

function SyncedLyrics({ lines }: { lines: readonly LyricsLine[] }) {
  const seek = usePlayerStore((s) => s.seek);
  const [active, setActive] = useState(() =>
    findLineIndex(lines, getAudio().currentTime * 1000, LINE_LEAD_MS),
  );
  const [held, setHeld] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLLIElement | null)[]>([]);
  const holdTimer = useRef<number | undefined>(undefined);
  const mounted = useRef(false);

  const register = useCallback((index: number, el: HTMLLIElement | null) => {
    itemRefs.current[index] = el;
  }, []);

  // ── цикл подсветки: requestAnimationFrame по audio.currentTime ──
  // setState - только при смене строки; заливка слов меняет CSS-переменную --p прямо в DOM
  useEffect(() => {
    const audio = getAudio();
    let raf = 0;
    let lastT = Number.NaN;
    let lastLine = -2;
    let spans: HTMLElement[] = [];
    let lastP: number[] = [];

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const tMs = audio.currentTime * 1000;
      if (tMs === lastT && lastLine !== -2) return;
      lastT = tMs;

      const lineIndex = findLineIndex(lines, tMs, LINE_LEAD_MS);
      if (lineIndex !== lastLine) {
        lastLine = lineIndex;
        setActive(lineIndex);
        const el = lineIndex >= 0 ? itemRefs.current[lineIndex] : null;
        spans = el ? Array.from(el.querySelectorAll<HTMLElement>('[data-word]')) : [];
        lastP = spans.map(() => Number.NaN);
      }
      const line = lineIndex >= 0 ? lines[lineIndex] : undefined;
      if (!line?.words || spans.length === 0) return;

      const current = findWordIndex(line.words, tMs);
      for (let i = 0; i < spans.length; i++) {
        const raw = i < current ? 1 : i > current ? 0 : wordProgress(line, i, tMs);
        const p = Math.round(raw * 100) / 100;
        if (p !== lastP[i]) {
          lastP[i] = p;
          spans[i]!.style.setProperty('--p', String(p));
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [lines]);

  // ── автоскролл: текущая строка держится в верхней трети панели ──
  const scrollToLine = useCallback((index: number, smooth: boolean) => {
    const box = scrollRef.current;
    const item = itemRefs.current[index];
    if (!box || !item) return;
    const top = Math.max(0, item.offsetTop + item.offsetHeight / 2 - box.clientHeight / 3);
    if (typeof box.scrollTo === 'function') {
      box.scrollTo({ top, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
    } else {
      box.scrollTop = top;
    }
  }, []);

  useEffect(() => {
    const instant = !mounted.current; // при открытии панели сразу встаём на строку, без долгого пролёта
    mounted.current = true;
    if (held || active < 0) return;
    const line = lines[active];
    if (!line || isShortPause(line)) return;
    scrollToLine(active, !instant);
  }, [active, held, lines, scrollToLine]);

  // ── ручная прокрутка: автоскролл замирает на 4 с ──
  const hold = useCallback(() => {
    setHeld(true);
    window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => setHeld(false), MANUAL_SCROLL_HOLD_MS);
  }, []);
  const release = useCallback(() => {
    window.clearTimeout(holdTimer.current);
    setHeld(false);
  }, []);
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (SCROLL_KEYS.has(e.key)) hold();
  };

  const onSeek = useCallback(
    (line: LyricsLine) => {
      release(); // клик по строке - явное действие: следуем за песней сразу
      seek(line.startMs / 1000);
    },
    [release, seek],
  );

  return (
    <>
      <div
        ref={scrollRef}
        className="lyrics__scroll"
        onWheel={hold}
        onTouchStart={hold}
        onTouchMove={hold}
        onTouchEnd={hold}
        onPointerDown={hold}
        onKeyDown={onKeyDown}
      >
        <ul className="lyrics__lines">
          {lines.map((line, i) => (
            <LyricItem
              key={i}
              line={line}
              index={i}
              state={i === active ? 'current' : i < active ? 'past' : 'future'}
              register={register}
              onSeek={onSeek}
            />
          ))}
        </ul>
      </div>
      {held && (
        <button type="button" className="lyrics__return" onClick={release}>
          <LocateFixed size={18} aria-hidden="true" />
          Вернуться к текущей строке
        </button>
      )}
    </>
  );
}
