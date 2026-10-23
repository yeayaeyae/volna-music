import { describe, expect, it } from 'vitest';
import { emptyReport } from './importer';
import { describeImportProblems, formatImportSummary, QUOTA_MESSAGE } from './report';

describe('formatImportSummary', () => {
  it('без пропусков', () => {
    expect(formatImportSummary({ ...emptyReport(), added: 3 })).toBe('Добавлено 3');
  });
  it('с пропусками по причинам', () => {
    const r = {
      ...emptyReport(),
      added: 5,
      duplicates: ['a.mp3'],
      unsupported: ['b.pdf'],
      unreadable: ['c.mp3'],
      noSpace: ['d.mp3', 'e.mp3'],
    };
    expect(formatImportSummary(r)).toBe(
      'Добавлено 5, пропущено 5 (дубликаты: 1, неподдерживаемый формат: 2, нет места: 2)',
    );
  });
});

describe('describeImportProblems', () => {
  it('называет файлы и поддерживаемые форматы', () => {
    const lines = describeImportProblems({ ...emptyReport(), unsupported: ['doc.pdf'] });
    expect(lines[0]).toContain('doc.pdf');
    expect(lines[0]).toContain('mp3, flac, ogg, opus, wav, m4a, aac');
  });
  it('сообщение о нехватке места', () => {
    const lines = describeImportProblems({ ...emptyReport(), noSpace: ['x.mp3'] });
    expect(lines[0]).toContain(QUOTA_MESSAGE);
  });
});
