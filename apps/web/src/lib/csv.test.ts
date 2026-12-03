import { describe, expect, it } from 'vitest';
import { csvCell, csvFileName, toCsv } from './csv';

describe('csvCell', () => {
  it('leaves plain values alone', () => {
    expect(csvCell('mock/echo')).toBe('mock/echo');
    expect(csvCell(42)).toBe('42');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('quotes delimiters, quotes and line breaks', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell('crlf\r\n')).toBe('"crlf\r\n"');
  });
});

describe('toCsv', () => {
  it('joins rows with CRLF and has no trailing newline', () => {
    const text = toCsv([
      ['timestamp', 'cost USD'],
      ['2026-12-03T00:00:00Z', '0.000024'],
    ]);
    expect(text).toBe('timestamp,cost USD\r\n2026-12-03T00:00:00Z,0.000024');
    expect(text.endsWith('\n')).toBe(false);
  });

  it('survives a spreadsheet-hostile cell verbatim', () => {
    const text = toCsv([['model'], ['=cmd|" /C calc"!A1']]);
    expect(text).toBe('model\r\n"=cmd|"" /C calc""!A1"');
  });
});

describe('csvFileName', () => {
  it('sanitises traversal and separators', () => {
    expect(csvFileName('../../etc/passwd')).toBe('etc-passwd.csv');
    expect(csvFileName('usage 2026-12-01..2026-12-03')).toBe('usage-2026-12-01-2026-12-03.csv');
  });

  it('falls back to a stable name', () => {
    expect(csvFileName('***')).toBe('export.csv');
    expect(csvFileName('')).toBe('export.csv');
  });
});
