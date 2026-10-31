import { useQuery } from '@tanstack/react-query';
import type { ImportItem } from '@volna/shared';
import { useMemo, useState } from 'react';
import { RequireAuth } from '../auth/RequireAuth';
import { MatchStep, type MatchState } from '../components/import/MatchStep';
import { ResultStep } from '../components/import/ResultStep';
import { SourceStep } from '../components/import/SourceStep';
import { publicConfigQuery } from '../config/publicConfig';
import { collectTrackIds } from '../import/matching';
import { usePageTitle } from '../lib/usePageTitle';

const STEPS = ['Источник', 'Сопоставление', 'Результат'] as const;

function defaultPlaylistName(sourceName: string | undefined): string {
  const name = sourceName?.trim();
  if (name) return name.slice(0, 100);
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `Импорт ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function Wizard() {
  const config = useQuery(publicConfigQuery());
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [items, setItems] = useState<ImportItem[]>([]);
  const [sourceName, setSourceName] = useState<string | undefined>();
  const [match, setMatch] = useState<MatchState | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [round, setRound] = useState(0);

  const trackIds = useMemo(
    () => (match ? collectTrackIds(match.entries, match.checked, match.picks) : []),
    [match],
  );

  function restart() {
    setItems([]);
    setSourceName(undefined);
    setMatch(null);
    setStep(1);
    setRound((r) => r + 1);
  }

  return (
    <section className="entity import-page">
      <h1>Перенос музыки</h1>
      <p className="muted">
        Перенесите плейлисты из других сервисов: найдём те же треки в каталоге Volna.
      </p>

      <ol className="steps" aria-label="Шаги переноса">
        {STEPS.map((label, i) => (
          <li
            key={label}
            className={`steps__item${step === i + 1 ? ' steps__item--current' : ''}${step > i + 1 ? ' steps__item--done' : ''}`}
            {...(step === i + 1 && { 'aria-current': 'step' as const })}
          >
            <span className="steps__num" aria-hidden="true">
              {i + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>

      {/* объявляются только итоги этапов, не каждая пачка */}
      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

      {step === 1 && (
        <SourceStep
          key={round}
          spotifyEnabled={config.data?.spotifyImportEnabled === true}
          announce={setAnnouncement}
          onLoaded={(src) => {
            setItems(src.items);
            setSourceName(src.name);
            setMatch(null);
            setStep(2);
          }}
        />
      )}
      {step === 2 && (
        <MatchStep
          items={items}
          state={match}
          onState={setMatch}
          announce={setAnnouncement}
          selectedCount={trackIds.length}
          onBack={() => {
            setMatch(null);
            setStep(1);
          }}
          onNext={() => setStep(3)}
        />
      )}
      {step === 3 && (
        <ResultStep
          trackIds={trackIds}
          defaultName={defaultPlaylistName(sourceName)}
          announce={setAnnouncement}
          onBack={() => setStep(2)}
          onRestart={restart}
        />
      )}
    </section>
  );
}

export function ImportPage() {
  usePageTitle('Перенос музыки');
  return (
    <RequireAuth title="Перенос музыки">
      <Wizard />
    </RequireAuth>
  );
}
