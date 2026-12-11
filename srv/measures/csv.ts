export function parseCsv(source: string): string[][] {
  if (typeof source !== 'string') throw new Error('CSV input must be text');
  if (source === '') return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  let endedWithRecordBreak = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    endedWithRecordBreak = false;

    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote && character !== ',' && character !== '\r' && character !== '\n') {
      throw new Error('Unexpected character after closing quote');
    }
    if (character === '"') {
      if (field !== '' || afterQuote) throw new Error('Unexpected quote in CSV field');
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
      afterQuote = false;
    } else if (character === '\r' || character === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      afterQuote = false;
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      endedWithRecordBreak = true;
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error('Unterminated quoted CSV field');
  if (!endedWithRecordBreak) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
