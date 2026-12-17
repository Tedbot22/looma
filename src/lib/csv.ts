// Turns rows into a CSV file the owner can open in Excel or Google Sheets, and downloads it.

export interface CsvColumn<T> {
  header: string
  value: (row: T) => string | number | null | undefined
}

// A cell that starts with = + - @ can be run as a formula by spreadsheets, so it gets a leading apostrophe.
// (Customer-typed text such as names and addresses ends up in these files.)
const cell = (v: string | number | null | undefined): string => {
  let s = v === null || v === undefined ? '' : String(v)
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const lines = [columns.map((c) => cell(c.header)).join(',')]
  for (const row of rows) lines.push(columns.map((c) => cell(c.value(row))).join(','))
  return lines.join('\r\n')
}

export function downloadCsv(filename: string, csv: string): void {
  // The byte-order mark makes Excel read accents and the naira sign correctly.
  const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
