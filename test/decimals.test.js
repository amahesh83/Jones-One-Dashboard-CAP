// SQLite never changes an amount: it reads it back digit for digit, or refuses to store it.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { parseDecimal, parseDecimalLoose, toFixedDecimal } from '../srv/measures/decimal.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
const { SELECT, INSERT, UPDATE } = cds.ql;

const line = (load_id, line_key, net_local) => ({
  load_id, company_code: 'S001', document_key: 'D', line_key, posting_date: '2026-01-02', origin: 'PO',
  event_kind: 'INVOICE', net_document: '1', currency_document: 'BHD', net_local, currency_local: 'BHD',
  reversal_document: '', reversal_line: '',
});
const stored = async (load_id) => (await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id })
  .orderBy('line_key'))).map((r) => r.net_local);
const store = (load_id, amounts) => db.run(INSERT.into('jod.core.InvoiceLines')
  .entries(amounts.map((a, i) => line(load_id, String(i).padStart(5, '0'), a))));

test('amounts of up to 15 digits are read back exactly', async () => {
  const given = ['900719925474.093', '-900719925474.093', '5000000000.123', '9007199254740.93',
    '123456789.123456', '0.1', '-7', '0', '999999999999999'];
  await store('A', given);
  assert.deepEqual(await stored('A'), ['900719925474.093000', '-900719925474.093000', '5000000000.123000',
    '9007199254740.930000', '123456789.123456', '0.100000', '-7.000000', '0.000000', '999999999999999.000000']);
});

test('so is every one of a few thousand large amounts with three decimals', async () => {
  // A fixed sequence of 13 to 15 digit amounts.
  let seed = 7;
  const digit = () => (seed = (seed * 48271) % 2147483647) % 10;
  const given = Array.from({ length: 3000 }, (_, i) => {
    const whole = `9${Array.from({ length: 9 + (i % 3) }, digit).join('')}`;
    return `${whole}.${digit()}${digit()}${1 + (digit() % 9)}000`;
  });
  await store('B', given);
  assert.deepEqual(await stored('B'), given);
});

test('an amount that cannot be held exactly is refused, not rounded', async () => {
  const refused = /cannot hold this amount exactly/;
  // Sixteen digits; a whole number of 18 that ends in zeros; too many places; not a plain number.
  for (const amount of ['90071992547409.93', '864000924007144000', '1000000000000000',
    '0.000123456789012345', '1e3', '+5']) {
    await assert.rejects(store('C', [amount]), refused, amount);
  }
  await store('C', ['1']);
  await assert.rejects(db.run(UPDATE('jod.core.InvoiceLines').set({ net_local: '9007199254740.993' })
    .where({ load_id: 'C' })), refused);
  assert.deepEqual(await stored('C'), ['1.000000']);
});

test('decimal binds reject malformed and out-of-scale values, including computed updates', async () => {
  const refused = /cannot hold this amount exactly/;
  for (const amount of ['', '.', '-', '0.1234567']) {
    await assert.rejects(store('SCALE', [amount]), refused, JSON.stringify(amount));
  }
  await store('SCALE', ['1']);
  await assert.rejects(db.run(UPDATE('jod.core.InvoiceLines').set({ net_local: '0.1234567' })
    .where({ load_id: 'SCALE' })), refused, 'out-of-scale update');
  await assert.rejects(db.run(UPDATE('jod.core.InvoiceLines').set({
    net_local: { xpr: [{ ref: ['net_local'] }, '+', { val: '0.1234567' }] },
  }).where({ load_id: 'SCALE' })), refused, 'out-of-scale computed update');
  assert.deepEqual(await stored('SCALE'), ['1.000000']);
});

test('a total is exact, or refused, never rounded', async () => {
  const total = async (load_id, amounts) => {
    if (amounts.length) await store(load_id, amounts);
    const [row] = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }).columns(
      { func: 'sum', args: [{ ref: ['net_local'] }], as: 'total', cast: { type: 'cds.Decimal', precision: 28, scale: 6 } }));
    return row.total;
  };
  assert.equal(await total('E', ['999999999999.999', '-0.998', '0.1']), '999999999999.101000');
  assert.equal(await total('F', ['-0.250', '0.1', '0.2', '-80']), '-79.950000');
  assert.equal(await total('none', []), null);
  // Each line fits; the totals take sixteen digits (…999.998 and …111.111).
  const refused = /cannot hold this amount exactly/;
  await assert.rejects(total('G', ['999999999999.999', '999999999999.999']), refused);
  await assert.rejects(total('H', ['123456789012.345', '987654321098.765', '0.001']), refused);
});

test('scientific decimal text is read exactly, without floating point', () => {
  const cases = [
    ['1e+2', 100n, 0, '100'],
    ['9.99e+9', 9990000000n, 0, '9990000000'],
    ['-1.23e+11', -123000000000n, 0, '-123000000000'],
    ['-1.5e-2', -15n, 3, '-0.015'],
    ['1.234E+3', 1234n, 0, '1234'],
    ['1e2', 100n, 0, '100'],
    ['1.5E-2', 15n, 3, '0.015'],
    ['0e+10', 0n, 0, '0'],
  ];
  for (const [text, coefficient, scale, plain] of cases) {
    const value = parseDecimalLoose(text);
    assert.deepEqual(value, { coefficient, scale }, text);
    assert.equal(toFixedDecimal(value, scale), plain, text);
  }
  // Plain text keeps its exact value and scale.
  assert.deepEqual(parseDecimalLoose('12.50'), { coefficient: 1250n, scale: 2 });
  assert.deepEqual(parseDecimalLoose('-7'), { coefficient: -7n, scale: 0 });
  // The strict parser used by every other measure still refuses scientific text.
  assert.throws(() => parseDecimal('1e+2'), /finite plain decimal/);
});

test('loose decimal parsing still refuses everything that is not a finite decimal', () => {
  for (const text of ['', ' ', 'NaN', 'Infinity', '-Infinity', '1e', '1e+', 'e+2', '1.2.3', '.5e2',
    ' 100', '100 ', '0x10', '1,000', '1e1e1', '1e+129', '1e+64', '1e+999']) {
    assert.throws(() => parseDecimalLoose(text), /finite decimal text|precision|plain decimal/, JSON.stringify(text));
  }
  for (const value of [null, undefined, 123, {}]) {
    assert.throws(() => parseDecimalLoose(value), /finite decimal text/, String(value));
  }
});

test('amounts are still numbers to the database', async () => {
  await store('D', ['9.5', '100', '10.00', '10']);
  const [{ top }] = await db.run(SELECT.from('jod.core.InvoiceLines')
    .columns('max(net_local) as top').where({ load_id: 'D' }));
  assert.equal(Number(top), 100);
  const over = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id: 'D', net_local: { '>': 9.9 } }));
  assert.equal(over.length, 3);
});

test('a large amount keeps every digit from RAW through to CORE', async () => {
  const load_id = await loadSynthetic(db, 'invoiced');
  // SAP stores two decimals; BHD has three, so this is 900719925474.093 dinars.
  await db.run(UPDATE('jod.raw.EKBE').set({ WRBTR: '9007199254740.93' }).where({ load_id, BELNR: '5100000001' }));
  await buildInvoiced(db, load_id);
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  const amounts = rows.map((r) => r.net_document);
  assert.ok(amounts.includes('900719925474.093000'), amounts.join(' '));
});
