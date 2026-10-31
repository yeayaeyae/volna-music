import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Footer } from '../Footer';
import { toRemoteTrack } from '../../catalog/playerTrack';
import { makeTrackDto } from '../../test/helpers';
import { LicenseLine } from './LicenseLine';

describe('LicenseLine и подвал', () => {
  it('Audius: «Powered by Audius» со ссылкой на sourceUrl вместо лицензии CC', () => {
    render(
      <LicenseLine
        artist="Артист"
        license="CC BY 3.0"
        source="audius"
        sourceUrl="https://audius.co/artist/track"
      />,
    );
    const link = screen.getByRole('link', { name: 'Powered by Audius' });
    expect(link).toHaveAttribute('href', 'https://audius.co/artist/track');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(screen.queryByText('CC BY 3.0')).not.toBeInTheDocument();
  });

  it('Jamendo: по-прежнему ссылка на CC-лицензию', () => {
    render(<LicenseLine artist="А" license="CC BY 3.0" source="jamendo" />);
    expect(screen.getByRole('link', { name: 'CC BY 3.0' })).toBeInTheDocument();
  });

  it('source и sourceUrl доезжают до трека плеера', () => {
    const t = toRemoteTrack(
      makeTrackDto(1, { source: 'audius', sourceUrl: 'https://audius.co/a/b' }),
      'search',
    );
    expect(t.remote).toMatchObject({ source: 'audius', sourceUrl: 'https://audius.co/a/b' });
  });

  it('подвал упоминает Audius рядом с Jamendo', () => {
    render(<Footer />);
    expect(screen.getByRole('link', { name: 'Audius' })).toHaveAttribute(
      'href',
      'https://audius.co',
    );
    expect(screen.getByRole('link', { name: 'Jamendo' })).toBeInTheDocument();
  });
});
