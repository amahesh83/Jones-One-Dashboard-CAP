// CSV and XLSX writers. Both take the same rows: exact decimal text, unknown as an empty cell,
// no total row. A text cell can never run as a spreadsheet formula.
import { crc32, deflateRawSync } from 'node:zlib';

export type Kind = 'text' | 'amount';
export interface Sheet {
  columns: Array<[string, Kind]>;
  rows: Array<Record<string, string | null | undefined>>;
  about: Array<[string, string]>;
}

// A formula starts with one of these, or does once spaces and line breaks are trimmed off.
const FORMULA = /^[\t\r]|^\s*[=+\-@]/;
const AMOUNT = /^-?\d+(\.\d+)?$/;

function checked(value: string | null | undefined, kind: Kind): string {
  const shown = value ?? '';
  if (kind === 'amount' && shown && !AMOUNT.test(shown)) throw new Error('A value does not match its column');
  return shown;
}

const csvField = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
const csvText = (value: string) => csvField(FORMULA.test(value) ? `'${value}` : value);

// UTF-8 with BOM, CRLF, RFC 4180 quoting; the notes come first as "# name,value" lines. A CSV file is its head
// followed by its rows, so a large one can be written a page of rows at a time.
const csvLines = (lines: string[]) => lines.map((line) => `${line}\r\n`).join('');

export function csvHead({ columns, about }: Omit<Sheet, 'rows'>): string {
  return `\uFEFF${csvLines([
    ...about.map(([name, value]) => `# ${csvField(name)},${csvText(value)}`),
    '',
    columns.map(([name]) => csvField(name)).join(','),
  ])}`;
}

export function csvRows(columns: Sheet['columns'], rows: Sheet['rows']): string {
  return csvLines(rows.map((row) => columns.map(([name, kind]) => {
    const value = checked(row[name], kind);
    return kind === 'amount' ? value : csvText(value);
  }).join(',')));
}

export function toCsv(sheet: Sheet): Buffer {
  return Buffer.from(csvHead(sheet) + csvRows(sheet.columns, sheet.rows), 'utf8');
}

function xml(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new Error('A text value cannot be held in a workbook');
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll('\r', '&#13;');
}

// Excel keeps 15 significant digits; a longer amount is stored as text so nothing is rounded.
const fitsExcel = (value: string) => value.replace(/[-.]/g, '').replace(/^0+/, '').length <= 15;

function cell(value: string, kind: Kind): string {
  if (value === '') return '<c/>';
  if (kind === 'amount' && fitsExcel(value)) return `<c><v>${value}</v></c>`;
  // An inline string is text to Excel whatever it starts with.
  return `<c t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const worksheet = (rows: string[][]) =>
  `<worksheet xmlns="${MAIN}"><sheetData>${rows.map((r) => `<row>${r.join('')}</row>`).join('')}</sheetData></worksheet>`;

export function toXlsx({ columns, rows, about }: Sheet): Buffer {
  const data = [
    columns.map(([name]) => cell(name, 'text')),
    ...rows.map((row) => columns.map(([name, kind]) => cell(checked(row[name], kind), kind))),
  ];
  const notes = about.map((pair) => pair.map((value) => cell(value, 'text')));
  const sheets = ['Rows', 'About this export'];
  return zip({
    '[Content_Types].xml': `<Types xmlns="${PACKAGE}/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>`
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join('')
      + '</Types>',
    '_rels/.rels': `<Relationships xmlns="${PACKAGE}/relationships">`
      + `<Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><sheets>`
      + sheets.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
      + '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PACKAGE}/relationships">`
      + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + '</Relationships>',
    'xl/worksheets/sheet1.xml': worksheet(data),
    'xl/worksheets/sheet2.xml': worksheet(notes),
  });
}

// A minimal zip: deflated entries, a central directory, an end record. Dated 1980-01-01.
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = Buffer.from(path);
    const raw = Buffer.from(content);
    const packed = deflateRawSync(raw);
    // Shared by both headers: version, flags, method, time, date, checksum and the two sizes.
    const shared = Buffer.alloc(22);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(8, 4);
    shared.writeUInt16LE(0x21, 8);
    shared.writeUInt32LE(crc32(raw), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(raw.length, 18);
    const lengths = Buffer.alloc(4); // name length, then no extra field
    lengths.writeUInt16LE(name.length, 0);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), shared, lengths, name, packed]);
    const tail = Buffer.alloc(18); // name length, no extra, comment or attributes, then where the entry starts
    tail.writeUInt16LE(name.length, 0);
    tail.writeUInt32LE(offset, 14);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00'), shared, tail, name]));
    parts.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}
