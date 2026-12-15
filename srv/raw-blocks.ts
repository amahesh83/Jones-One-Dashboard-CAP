// Reading RAW in blocks of PO numbers, so a builder never holds a whole big table (EKPO, EKBE, EKKN) in Node memory (jod-srv has 512 MB;
// the 15 Dec 2026 run died in the build phase). Rows of one PO never span two blocks, so any per-PO or per-PO-item rule gives the same
// result as reading the whole table.
import cds from '@sap/cds';

/** PO numbers per block of reads. */
export const PO_BLOCK = 2000;

/** The distinct values of `column` in a RAW table for the given filter, sorted. One short string per PO, never the rows. */
export async function distinctNumbers(db: any, table: string, where: Record<string, unknown>, column = 'EBELN'): Promise<string[]> {
  const { SELECT } = (cds as any).ql;
  const rows: Record<string, unknown>[] = await db.run(SELECT.distinct.from(`jod.raw.${table}`).columns(column).where(where).orderBy(column));
  return rows.map((row) => String(row[column]));
}

export function inBlocks<T>(list: T[], size = PO_BLOCK): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('Block size must be a positive whole number');
  const blocks: T[][] = [];
  for (let at = 0; at < list.length; at += size) blocks.push(list.slice(at, at + size));
  return blocks;
}
