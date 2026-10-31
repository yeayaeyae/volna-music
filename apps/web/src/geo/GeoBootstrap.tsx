import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useAuth } from '../auth/useAuth';
import { geoSettingsQuery } from './api';
import { useGeoStore } from './geoStore';
import { runNearbyHint } from './hint';

/**
 * Подтягивает настройку гео-памяти (запрос без координат) и зеркалит её в geoStore.
 * Геолокацию отсюда не трогаем: подсказка идёт только при enabled и динамически грузит модуль position.
 */
export function GeoBootstrap() {
  const { isAuthed } = useAuth();
  const q = useQuery({ ...geoSettingsQuery(), enabled: isAuthed });
  const apply = useGeoStore((s) => s.apply);
  const reset = useGeoStore((s) => s.reset);
  const enabled = isAuthed && q.data?.enabled === true;

  useEffect(() => {
    if (q.data && isAuthed) apply(q.data);
  }, [q.data, isAuthed, apply]);

  useEffect(() => {
    if (!isAuthed) reset();
  }, [isAuthed, reset]);

  useEffect(() => {
    if (enabled) void runNearbyHint();
  }, [enabled]);

  return null;
}
