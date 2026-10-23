import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// без globals: true testing-library не чистит DOM сам
afterEach(() => cleanup());
