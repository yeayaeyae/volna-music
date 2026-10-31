import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, MapPin, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiRequestError } from '../api/client';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { pushToast } from '../toast/toastStore';
import {
  deleteGeoMemory,
  downloadExport,
  geoSettingsQuery,
  putGeoSettings,
  type GeoSettingsInput,
} from './api';
import { GeoConsentDialog } from './GeoConsentDialog';
import { useGeoStore } from './geoStore';
import type { GeoPrecision, GeoSettingsDto } from './types';

const MAX_ZONES = 5;
const RADII = [200, 300, 500, 1000];

function toInput(s: GeoSettingsDto, patch: Partial<GeoSettingsInput>): GeoSettingsInput {
  return {
    enabled: s.enabled,
    precision: s.precision,
    consentVersion: s.currentConsentVersion,
    homeZones: s.homeZones.map(({ lat, lng, radiusM }) => ({ lat, lng, radiusM })),
    ...patch,
  };
}

/** Раздел «Приватность → Гео-память» на странице настроек. */
export function GeoPrivacySection() {
  const qc = useQueryClient();
  const q = useQuery(geoSettingsQuery());
  const apply = useGeoStore((s) => s.apply);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [radius, setRadius] = useState(300);
  const [zoneError, setZoneError] = useState<string | null>(null);

  const settings = q.data;

  function store(next: GeoSettingsDto) {
    qc.setQueryData(geoSettingsQuery().queryKey, next);
    apply(next);
    void qc.invalidateQueries({
      queryKey: ['me', 'geo'],
      predicate: (qq) => qq.queryKey[2] !== 'settings',
    });
  }

  async function save(patch: Partial<GeoSettingsInput>, okMessage?: string): Promise<boolean> {
    if (!settings) return false;
    try {
      store(await putGeoSettings(toInput(settings, patch)));
      if (okMessage) pushToast(okMessage, 'success');
      return true;
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'GEO_CONSENT_OUTDATED') void q.refetch();
      pushToast('Не удалось сохранить настройку. Попробуйте ещё раз.', 'error');
      return false;
    }
  }

  async function enable(precision: GeoPrecision) {
    if (!settings || busy) return;
    setBusy(true);
    setError(null);
    try {
      // Разрешение браузера запрашиваем только здесь: после экрана согласия и по кнопке «Включить».
      const pos = await import('./position');
      try {
        await pos.getPosition({ maximumAge: 5 * 60_000, timeout: 15_000 });
      } catch (e) {
        if (pos.isDenied(e) || !pos.isSupported()) {
          setError(
            pos.isSupported()
              ? 'Доступ к положению запрещён в браузере. Разрешите его в настройках сайта и повторите.'
              : 'Этот браузер не поддерживает определение положения.',
          );
          return;
        }
        /* таймаут или «положение недоступно»: разрешение выдано, включаем */
      }
      const ok = await save({ enabled: true, precision }, 'Гео-память включена');
      if (ok) setConsent(false);
    } finally {
      setBusy(false);
    }
  }

  async function addZone() {
    if (!settings) return;
    setZoneError(null);
    setBusy(true);
    try {
      const pos = await import('./position');
      const fix = await pos.getPosition({ maximumAge: 60_000, timeout: 15_000 });
      const zones = toInput(settings, {}).homeZones;
      await save(
        { homeZones: [...zones, { lat: fix.lat, lng: fix.lng, radiusM: radius }] },
        'Домашняя зона добавлена',
      );
    } catch {
      setZoneError('Не удалось определить текущее место. Проверьте разрешение браузера.');
    } finally {
      setBusy(false);
    }
  }

  async function removeZone(index: number) {
    if (!settings) return;
    const zones = toInput(settings, {}).homeZones.filter((_, i) => i !== index);
    await save({ homeZones: zones }, 'Зона удалена');
  }

  async function wipe() {
    setConfirm(false);
    try {
      await deleteGeoMemory();
      await q.refetch().then((r) => r.data && apply(r.data));
      void qc.invalidateQueries({ queryKey: ['me', 'geo'] });
      pushToast('Гео-память выключена, данные стёрты', 'success');
    } catch {
      pushToast('Не удалось стереть данные. Попробуйте ещё раз.', 'error');
    }
  }

  async function exportData() {
    try {
      await downloadExport();
    } catch {
      pushToast('Не удалось скачать данные. Лимит: один запрос в минуту.', 'error');
    }
  }

  return (
    <section className="geo-privacy" aria-labelledby="geo-privacy-title">
      <h2 id="geo-privacy-title">Приватность</h2>
      <div className="geo-privacy__head">
        <div>
          <h3>Гео-память</h3>
          <p className="muted">
            Volna запоминает, где вы слушали музыку, и показывает это на карте, только вам. По
            умолчанию выключено.
          </p>
        </div>
        <label className="switch">
          <input
            type="checkbox"
            role="switch"
            aria-label="Гео-память"
            checked={settings?.enabled === true}
            disabled={!settings || busy}
            onChange={(e) => {
              if (e.target.checked) {
                setError(null);
                setConsent(true);
              } else {
                void save({ enabled: false }, 'Гео-память выключена');
              }
            }}
          />
          <span className="switch__label">{settings?.enabled ? 'Вкл' : 'Выкл'}</span>
        </label>
      </div>
      {q.isError && <p className="muted">Настройка пока недоступна.</p>}

      {settings?.enabled && (
        <>
          <fieldset className="field">
            <legend>Точность</legend>
            <div className="segmented">
              {(
                [
                  ['precise', '≈150 м'],
                  ['approx', 'Приблизительно ≈1 км'],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="segmented__item">
                  <input
                    type="radio"
                    name="geo-precision-setting"
                    checked={settings.precision === value}
                    onChange={() => void save({ precision: value })}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="field">
            <h3>
              Домашние зоны ({settings.homeZones.length}/{MAX_ZONES})
            </h3>
            <p className="muted">Внутри зоны ничего не записывается.</p>
            {settings.homeZones.length > 0 && (
              <ul className="geo-zones">
                {settings.homeZones.map((z, i) => (
                  <li key={`${z.lat}:${z.lng}:${i}`}>
                    <span>
                      {z.lat.toFixed(3)}, {z.lng.toFixed(3)} · {z.radiusM} м
                    </span>
                    <button
                      type="button"
                      className="icon-btn icon-btn--sm"
                      aria-label={`Удалить зону ${z.lat.toFixed(3)}, ${z.lng.toFixed(3)}`}
                      onClick={() => void removeZone(i)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="toolbar">
              <label>
                <span className="muted">Радиус </span>
                <select value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
                  {RADII.map((r) => (
                    <option key={r} value={r}>
                      {r} м
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn--secondary"
                disabled={busy || settings.homeZones.length >= MAX_ZONES}
                onClick={() => void addZone()}
              >
                <MapPin size={18} aria-hidden="true" /> Добавить текущее место
              </button>
            </div>
            {zoneError && (
              <p className="form-error" role="alert">
                {zoneError}
              </p>
            )}
          </div>
        </>
      )}

      {settings && (
        <div className="toolbar">
          <button type="button" className="btn btn--secondary" onClick={() => void exportData()}>
            <Download size={18} aria-hidden="true" /> Скачать мои данные
          </button>
          <button type="button" className="btn btn--danger" onClick={() => setConfirm(true)}>
            Выключить и стереть всё
          </button>
        </div>
      )}
      <p>
        <Link to="/memories">Открыть карту гео-памяти</Link>
      </p>

      {consent && (
        <GeoConsentDialog
          busy={busy}
          error={error}
          onEnable={(p) => void enable(p)}
          onCancel={() => setConsent(false)}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title="Выключить и стереть всё?"
          message="Гео-память выключится, все записанные места и домашние зоны будут удалены безвозвратно."
          confirmLabel="Выключить и стереть"
          onConfirm={() => void wipe()}
          onCancel={() => setConfirm(false)}
        />
      )}
    </section>
  );
}
