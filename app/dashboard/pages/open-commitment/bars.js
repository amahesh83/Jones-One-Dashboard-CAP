// The length of a chart bar, worked out from the exact decimal text: no amount is turned into a float.
export function parseAmountUnits(value) {
  const match = /^(-?)([0-9]+)(?:[.]([0-9]{1,6}))?$/.exec(String(value));
  if (!match) return null;
  const magnitude = BigInt(match[2]) * 1000000n + BigInt((match[3] ?? '').padEnd(6, '0'));
  return match[1] === '-' ? -magnitude : magnitude;
}

export function absolute(value) {
  return value < 0n ? -value : value;
}

export function percentWidth(value, maximum) {
  if (value === 0n || maximum === 0n) return '0%';
  const hundredths = (absolute(value) * 10000n) / maximum;
  return String(hundredths / 100n) + '.' + String(hundredths % 100n).padStart(2, '0') + '%';
}
