export type CsvValue = string | number | null | undefined;

/**
 * RFC 4180 field escaping: quote only when the value contains a delimiter, a quote or a line
 * break, and double any embedded quote. Values with leading/trailing spaces are left unquoted —
 * the CSV spec keeps them and every consumer this console targets reads them back verbatim.
 */
export function csvCell(value: CsvValue): string {
  const raw = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

/** Rows in, CSV text out. CRLF line endings per RFC 4180; no trailing newline. */
export function toCsv(rows: CsvValue[][]): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

const SAFE_NAME = /[^A-Za-z0-9_-]+/g;

/**
 * Keep a caller-supplied prefix from escaping the download name: path separators, dots (so `..`
 * cannot look like a traversal segment) and anything non-ASCII collapse to single dashes.
 */
export function csvFileName(prefix: string): string {
  const cleaned = prefix
    .replace(SAFE_NAME, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return `${cleaned || 'export'}.csv`;
}

/**
 * Trigger a client-side download. A Blob URL keeps the whole export local: no request carries the
 * user's usage to a server just to format it. The caller revokes nothing — the URL is released on
 * the next tick, after the browser has started the download.
 */
export function downloadCsv(fileName: string, rows: CsvValue[][]): void {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
