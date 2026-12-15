/** Adds `value` to the list kept under `key`, creating it. Never `map.set(key, [...(map.get(key) ?? []), value])`: that copies the whole list for
 *  every row, which is quadratic. On the first jod-dev run it killed the app out of memory (about 66,000 PO numbers). */
export function addTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value); else map.set(key, [value]);
}
