import { Check, CloudOff, Heart, ImagePlus, RotateCcw } from 'lucide-react';
import { useRef, useState, type CSSProperties } from 'react';
import { useAuthStore } from '../auth/authStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ACCENT_PRESETS, GRADIENT_PRESETS } from '../settings/presets';
import { useSettingsStore } from '../settings/settingsStore';
import { useSyncStore } from '../settings/sync';
import type { Density, FontSize, ThemeMode } from '../settings/types';
import { GeoPrivacySection } from '../geo/GeoPrivacySection';
import { usePageTitle } from '../lib/usePageTitle';

interface Option<T extends string> {
  value: T;
  label: string;
}

function RadioGroup<T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  name: string;
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="field">
      <legend>{legend}</legend>
      <div className="segmented">
        {options.map((o) => (
          <label key={o.value} className="segmented__item">
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const THEME_OPTIONS: Option<ThemeMode>[] = [
  { value: 'dark', label: 'Тёмная' },
  { value: 'light', label: 'Светлая' },
  { value: 'system', label: 'Системная' },
];
const FONT_OPTIONS: Option<FontSize>[] = [
  { value: 's', label: 'S' },
  { value: 'm', label: 'M' },
  { value: 'l', label: 'L' },
];
const DENSITY_OPTIONS: Option<Density>[] = [
  { value: 'normal', label: 'Обычная' },
  { value: 'compact', label: 'Компактная' },
];
const BG_OPTIONS: Option<'solid' | 'gradient' | 'image'>[] = [
  { value: 'solid', label: 'Сплошной' },
  { value: 'gradient', label: 'Градиент' },
  { value: 'image', label: 'Картинка' },
];

function Preview() {
  return (
    <div className="preview" aria-label="Предпросмотр оформления" role="group">
      <div className="preview__card">
        <div className="preview__cover" aria-hidden="true">
          <Heart size={28} />
        </div>
        <div className="preview__text">
          <div className="preview__title">Название трека</div>
          <div className="muted">Исполнитель · Альбом</div>
        </div>
      </div>
      <div className="preview__actions">
        <button type="button" className="btn btn--primary">
          Основная кнопка
        </button>
        <button type="button" className="btn btn--secondary">
          Вторичная
        </button>
        <input
          className="range preview__range"
          type="range"
          min={0}
          max={100}
          defaultValue={40}
          style={{ '--fill': '40%' } as CSSProperties}
          aria-label="Пример ползунка"
        />
      </div>
    </div>
  );
}

export function SettingsPage() {
  usePageTitle('Оформление');
  const settings = useSettingsStore((s) => s.settings);
  const imageUrl = useSettingsStore((s) => s.imageUrl);
  const imageChecked = useSettingsStore((s) => s.imageChecked);
  const setSimple = useSettingsStore((s) => s.setSimple);
  const setAccent = useSettingsStore((s) => s.setAccent);
  const setBackgroundType = useSettingsStore((s) => s.setBackgroundType);
  const setImageParams = useSettingsStore((s) => s.setImageParams);
  const setBackgroundImage = useSettingsStore((s) => s.setBackgroundImage);
  const reset = useSettingsStore((s) => s.reset);
  const isAuthed = useAuthStore((s) => s.status === 'authed');
  const syncStatus = useSyncStore((s) => s.status);

  const [imageError, setImageError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const bg = settings.background;

  const onPickImage = async (file: File | undefined) => {
    if (!file) return;
    setImageError(await setBackgroundImage(file));
  };

  return (
    <section className="settings-page">
      <h1>Оформление</h1>
      <p className="muted">
        {isAuthed
          ? 'Изменения применяются сразу, сохраняются на этом устройстве и в вашем профиле.'
          : 'Изменения применяются сразу и сохраняются на этом устройстве. Войдите, чтобы оформление было одинаковым на всех устройствах.'}
      </p>
      {isAuthed && syncStatus === 'error' && (
        <p className="sync-badge" role="status">
          <CloudOff size={14} aria-hidden="true" /> Не сохранено в профиле
        </p>
      )}

      <Preview />

      <RadioGroup
        legend="Тема"
        name="theme"
        value={settings.theme}
        options={THEME_OPTIONS}
        onChange={(v) => setSimple('theme', v)}
      />

      <fieldset className="field">
        <legend>Акцентный цвет</legend>
        <div className="swatches">
          {ACCENT_PRESETS.map((p) => {
            const active = settings.accent.toLowerCase() === p.color;
            return (
              <button
                key={p.id}
                type="button"
                className="swatch"
                style={{ background: p.color }}
                aria-label={p.label}
                aria-pressed={active}
                onClick={() => setAccent(p.color)}
              >
                {active && <Check size={18} aria-hidden="true" />}
              </button>
            );
          })}
          <label className="custom-color">
            <input
              type="color"
              value={settings.accent}
              onChange={(e) => setAccent(e.target.value)}
              aria-label="Свой цвет"
            />
            <span>Свой цвет</span>
          </label>
        </div>
      </fieldset>

      <RadioGroup
        legend="Фон"
        name="bg"
        value={bg.type}
        options={BG_OPTIONS}
        onChange={(v) => setBackgroundType(v)}
      />

      {bg.type === 'gradient' && (
        <div className="swatches swatches--wide" role="group" aria-label="Градиенты">
          {GRADIENT_PRESETS.map((g) => (
            <button
              key={g.id}
              type="button"
              className="swatch swatch--gradient"
              style={{ '--g-dark': g.dark, '--g-light': g.light } as CSSProperties}
              aria-label={g.label}
              aria-pressed={bg.gradientId === g.id}
              onClick={() => setBackgroundType('gradient', g.id)}
            >
              {bg.gradientId === g.id && <Check size={18} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}

      {bg.type === 'image' && (
        <div className="field">
          <div className="toolbar">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => fileInput.current?.click()}
            >
              <ImagePlus size={18} aria-hidden="true" />{' '}
              {imageUrl ? 'Заменить изображение' : 'Выбрать изображение'}
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void onPickImage(file);
            }}
          />
          <p className="muted">
            JPEG, PNG или WebP до 10 МБ. Картинка хранится только на этом устройстве.
          </p>
          {imageChecked && !imageUrl && !imageError && (
            <p className="hint" role="status">
              Выберите изображение для фона на этом устройстве
            </p>
          )}
          {imageError && (
            <p className="hint hint--error" role="alert">
              {imageError}
            </p>
          )}
          <label className="slider-field">
            <span>
              Размытие: <output>{bg.blur} px</output>
            </span>
            <input
              className="range"
              type="range"
              min={0}
              max={30}
              step={1}
              value={bg.blur}
              style={{ '--fill': `${(bg.blur / 30) * 100}%` } as CSSProperties}
              onChange={(e) => setImageParams({ blur: Number(e.target.value) })}
            />
          </label>
          <label className="slider-field">
            <span>
              Затемнение: <output>{bg.dim}%</output>
            </span>
            <input
              className="range"
              type="range"
              min={0}
              max={80}
              step={1}
              value={bg.dim}
              style={{ '--fill': `${(bg.dim / 80) * 100}%` } as CSSProperties}
              onChange={(e) => setImageParams({ dim: Number(e.target.value) })}
            />
          </label>
        </div>
      )}

      <RadioGroup
        legend="Размер шрифта"
        name="font"
        value={settings.fontSize}
        options={FONT_OPTIONS}
        onChange={(v) => setSimple('fontSize', v)}
      />

      <RadioGroup
        legend="Плотность"
        name="density"
        value={settings.density}
        options={DENSITY_OPTIONS}
        onChange={(v) => setSimple('density', v)}
      />

      <div className="toolbar">
        <button type="button" className="btn btn--ghost" onClick={() => setConfirmReset(true)}>
          <RotateCcw size={18} aria-hidden="true" /> Сбросить
        </button>
      </div>

      {isAuthed && <GeoPrivacySection />}

      {confirmReset && (
        <ConfirmDialog
          title="Сбросить оформление?"
          message="Тема, цвета, фон, шрифт и плотность вернутся к значениям по умолчанию. Своя картинка фона будет удалена с этого устройства."
          confirmLabel="Сбросить"
          onConfirm={() => {
            setConfirmReset(false);
            setImageError(null);
            void reset();
          }}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </section>
  );
}
