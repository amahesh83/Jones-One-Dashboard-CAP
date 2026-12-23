// AUD-11: the middle axis label must sit halfway between the top and bottom
// labels, inside the chart. Its value is held at one more decimal place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trendGeometry } from '../app/dashboard/company-first/model.js';

const ticksFor = (values) => trendGeometry(values.map((value, index) => ({ label: `p${index}`, value }))).ticks;

for (const [name, values, label] of [
  ['positive values', ['10', '40', '90'], '45'],
  ['negative values only (the scale mirrors them)', ['-10', '-40', '-90'], '0'],
  ['values across zero', ['-20', '10', '80'], '30'],
  ['decimal amounts', ['100.25', '300.75'], '150.375'],
]) {
  test(`middle axis label is halfway for ${name}`, () => {
    const ticks = ticksFor(values);
    const [top, mid, bottom] = ['top', 'mid', 'bottom'].map((key) => ticks.find((tick) => tick.key === key));
    assert.equal(mid.y, 50);
    assert.ok(top.y < mid.y && mid.y < bottom.y);
    assert.equal(mid.label.replace(/,/g, ''), label);
  });
}
