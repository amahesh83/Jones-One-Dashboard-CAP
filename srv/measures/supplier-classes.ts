import { addDecimal, compareDecimal, parseDecimal, toFixedDecimal, type Decimal } from './decimal.ts';

export const SUPPLIER_CLASSES = [
  'CREDITOR',
  'SUBCONTRACTOR',
  'INTERNAL_EMPLOYEE',
  'INTERCOMPANY',
  'PROVISIONAL_OTHER',
  'UNCLASSIFIED',
] as const;

export type SupplierClass = typeof SUPPLIER_CLASSES[number];
export type SupplierClassRow = {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  supplier_key: string | null;
  amount: string;
  row_key: string;
};

export type SupplierClassGroup = {
  basis: SupplierClassRow['basis'];
  company_code: string;
  currency: string;
  invoiced: string;
  buckets: Array<{ bucket: SupplierClass; amount: string; row_keys: string[] }>;
};

type Bucket = { amount: Decimal; row_keys: string[] };
type Group = {
  basis: SupplierClassRow['basis'];
  company_code: string;
  currency: string;
  scale: number;
  invoiced: Decimal;
  buckets: Map<SupplierClass, Bucket>;
};

function fail(message: string): never {
  throw new Error(message);
}

export function classifySupplier(supplier: string | null): SupplierClass {
  if (supplier === null) return 'UNCLASSIFIED';
  const stripped = supplier.trim().toUpperCase().replace(/^0+/, '');
  if (!stripped) return 'UNCLASSIFIED';
  if (stripped.startsWith('IC')) return 'INTERCOMPANY';
  if (/^\d{4}$/.test(stripped)) return 'INTERNAL_EMPLOYEE';
  if (stripped.startsWith('1')) return 'CREDITOR';
  if (stripped.startsWith('8')) return 'SUBCONTRACTOR';
  if (/^[56]/.test(stripped)) return 'PROVISIONAL_OTHER';
  return 'UNCLASSIFIED';
}

function groupKey(row: SupplierClassRow): string {
  return JSON.stringify([row.basis, row.company_code, row.currency]);
}

function compareGroups(left: Group, right: Group): number {
  return JSON.stringify([left.basis, left.company_code, left.currency])
    .localeCompare(JSON.stringify([right.basis, right.company_code, right.currency]));
}

function validateRow(row: SupplierClassRow): void {
  if (!row || !['DOCUMENT', 'LOCAL'].includes(row.basis) ||
      typeof row.company_code !== 'string' || !row.company_code.trim() ||
      !/^[A-Z]{3}$/.test(row.currency) ||
      !(row.supplier_key === null || typeof row.supplier_key === 'string') ||
      typeof row.row_key !== 'string' || !row.row_key.trim()) {
    fail('Invalid supplier class row');
  }
}

export function calculateSupplierClasses(rows: SupplierClassRow[]): { groups: SupplierClassGroup[] } {
  if (!Array.isArray(rows)) return fail('Supplier class rows must be an array');
  const groups = new Map<string, Group>();
  const seenRows = new Set<string>();

  for (const row of rows) {
    validateRow(row);
    const amount = parseDecimal(row.amount);
    const key = groupKey(row);
    const rowIdentity = JSON.stringify([key, row.row_key]);
    if (seenRows.has(rowIdentity)) return fail('Duplicate supplier class row key');
    seenRows.add(rowIdentity);

    let group = groups.get(key);
    if (!group) {
      group = {
        basis: row.basis,
        company_code: row.company_code,
        currency: row.currency,
        scale: amount.scale,
        invoiced: parseDecimal('0'),
        buckets: new Map(SUPPLIER_CLASSES.map((bucket) => [bucket, { amount: parseDecimal('0'), row_keys: [] }])),
      };
      groups.set(key, group);
    }

    group.scale = Math.max(group.scale, amount.scale);
    group.invoiced = addDecimal(group.invoiced, amount);
    const bucket = group.buckets.get(classifySupplier(row.supplier_key));
    if (!bucket) return fail('Supplier class missing from bucket set');
    bucket.amount = addDecimal(bucket.amount, amount);
    bucket.row_keys.push(row.row_key);
  }

  const result = [...groups.values()].sort(compareGroups).map((group) => {
    const buckets = SUPPLIER_CLASSES.map((bucketName) => {
      const bucket = group.buckets.get(bucketName);
      if (!bucket) return fail('Supplier class missing from bucket set');
      return {
        bucket: bucketName,
        amount: toFixedDecimal(bucket.amount, group.scale),
        row_keys: bucket.row_keys.sort(),
      };
    });
    const bucketTotal = buckets.reduce((total, bucket) => addDecimal(total, parseDecimal(bucket.amount)), parseDecimal('0'));
    if (compareDecimal(bucketTotal, group.invoiced) !== 0) return fail('Supplier classes do not reconcile to Invoiced');
    return {
      basis: group.basis,
      company_code: group.company_code,
      currency: group.currency,
      invoiced: toFixedDecimal(group.invoiced, group.scale),
      buckets,
    };
  });

  return { groups: result };
}
