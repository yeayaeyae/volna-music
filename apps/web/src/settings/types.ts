import type { UiSettings } from '@volna/shared';

// Источник истины — uiSettingsSchema / UiSettings / defaultUiSettings из @volna/shared.
// Здесь только удобные псевдонимы типов для компонентов.
export type Background = UiSettings['background'];
export type ThemeMode = UiSettings['theme'];
export type FontSize = UiSettings['fontSize'];
export type Density = UiSettings['density'];
