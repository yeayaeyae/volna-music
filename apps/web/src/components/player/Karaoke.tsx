import type { LyricsLine, ParsedLyrics } from '@volna/shared';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { findLineIndex, findWordIndex, LINE_LEAD_MS, wordProgress } from '../../lyrics/timing';
import { withWordTimings } from '../../player/kinetic';
import { getAudio, usePlayerStore } from '../../player/playerStore';

/**
 * Режим караоке: название одной строкой (заливается по прогрессу трека), артист и четыре строки
 * текста: предыдущая, текущая (слова заливаются при пении), следующая и через одну.
 * Слова берутся из Enhanced LRC; если их нет, делятся поровну на 85 % длительности строки.
 */
export function Karaoke({
  lyrics,
  title,
  artist,
}: {
  lyrics: ParsedLyrics | null;
  title: string;
  artist: ReactNode;
}) {
  return (
    <section className="karaoke" aria-label="Текст песни">
      <div className="kmini" aria-hidden="true">
        <span className="kmini__o" data-text={title.toUpperCase()} />
        <span className="kmini__f" data-text={title.toUpperCase()} />
      </div>
      <div className="kmini-artist">{artist}</div>
      {lyrics === null ? (
        <p className="karaoke__status">Загружаем текст…</p>
      ) : lyrics.format === 'plain' ? (
        <PlainLines lines={lyrics.lines} />
      ) : (
        <SyncedLines lines={lyrics.lines} />
      )}
    </section>
  );
}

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

function PlainLines({ lines }: { lines: readonly LyricsLine[] }) {
  const stanzas = useMemo(() => toStanzas(lines), [lines]);
  return (
    <div className="karaoke__plain">
      <p className="karaoke__note">Текст без синхронизации</p>
      {/* прокручиваемая область доступна с клавиатуры (стрелки, PageUp/PageDown) */}
      <div className="karaoke__scroll" tabIndex={0}>
        {stanzas.map((stanza, i) => (
          <p key={i} className="karaoke__stanza">
            {stanza.map((text, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {text}
              </Fragment>
            ))}
          </p>
        ))}
      </div>
    </div>
  );
}

/** Позиция последнего элемента `shown`, не превосходящего `active` (-1, если такого нет). */
function lastAtOrBefore(shown: readonly number[], active: number): number {
  let pos = -1;
  for (let i = 0; i < shown.length; i++) {
    if (shown[i]! <= active) pos = i;
    else break;
  }
  return pos;
}

function SyncedLines({ lines }: { lines: readonly LyricsLine[] }) {
  const seek = usePlayerStore((s) => s.seek);
  const boxRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(() =>
    findLineIndex(lines, getAudio().currentTime * 1000, LINE_LEAD_MS),
  );

  // строки с текстом; пустые (паузы) в караоке не показываются, во время паузы горят точки
  const shown = useMemo(() => lines.flatMap((l, i) => (l.text === '' ? [] : [i])), [lines]);
  const pos = lastAtOrBefore(shown, active);
  const inPause = active >= 0 && lines[active]!.text === '';
  const curIdx = !inPause && pos >= 0 ? shown[pos]! : -1;
  const prevIdx = (inPause ? shown[pos] : shown[pos - 1]) as number | undefined;
  const next1 = shown[pos + 1];
  const next2 = shown[pos + 2];

  const curLine = useMemo(
    () =>
      curIdx >= 0 ? withWordTimings(lines[curIdx]!, lines[curIdx + 1]?.startMs ?? null) : null,
    [lines, curIdx],
  );

  // цикл по audio.currentTime: React-состояние меняется только при смене строки,
  // заливка слов - CSS-переменная --p прямо в DOM
  useEffect(() => {
    const audio = getAudio();
    let raf = 0;
    let lastLine = -2;
    let lastP: number[] = [];
    let lastKey = '';

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const tMs = audio.currentTime * 1000;
      const lineIndex = findLineIndex(lines, tMs, LINE_LEAD_MS);
      if (lineIndex !== lastLine) {
        lastLine = lineIndex;
        setActive(lineIndex);
      }
      const box = boxRef.current;
      const curEl = box?.querySelector<HTMLElement>('[data-cur]');
      const line = lineIndex >= 0 ? lines[lineIndex] : undefined;
      if (!curEl || !line || line.text === '' || curEl.dataset.line !== String(lineIndex)) return;
      const timed = withWordTimings(line, lines[lineIndex + 1]?.startMs ?? null);
      const words = timed.words;
      if (!words) return;
      const spans = curEl.querySelectorAll<HTMLElement>('.kw');
      const key = `${lineIndex}:${spans.length}`;
      if (key !== lastKey) {
        lastKey = key;
        lastP = [];
      }
      const current = findWordIndex(words, tMs);
      for (let i = 0; i < spans.length; i++) {
        const raw = i < current ? 1 : i > current ? 0 : wordProgress(timed, i, tMs);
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

  const jump = (index: number) => seek(lines[index]!.startMs / 1000);
  const lineButton = (index: number | undefined, cls: string) =>
    index === undefined ? null : (
      <button type="button" className={`kl ${cls}`} onClick={() => jump(index)}>
        {lines[index]!.text}
      </button>
    );

  return (
    <div ref={boxRef} className="klines" data-par={Math.abs(active) % 2}>
      {lineButton(prevIdx, 'kl--prev')}
      <div
        className="kl kl--cur"
        data-cur=""
        data-line={curIdx}
        aria-current={curLine ? 'true' : undefined}
      >
        {curLine ? (
          <>
            <span className="visually-hidden">{lines[curIdx]!.text}</span>
            {curLine.words!.map((w, i) => (
              <span key={`${curIdx}:${i}`} className="kw" data-text={w.text} aria-hidden="true" />
            ))}
          </>
        ) : (
          <span className="kl__dots" aria-hidden="true">
            · · ·
          </span>
        )}
      </div>
      {lineButton(next1, 'kl--next')}
      {lineButton(next2, 'kl--next2')}
    </div>
  );
}
