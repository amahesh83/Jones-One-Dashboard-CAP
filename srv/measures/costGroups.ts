// Cost groups from SAP's cost element group sets (docs/measures/project-costs.md). The groups are the sets directly
// under the set the deployment names; a group holds the cost element ranges of its own set and of every set below it.

/** An account number as SAP stores it: digits filled with zeros to ten places, anything else as it is. */
export function accountKey(value: unknown): string {
  const text = String(value ?? '').trim();
  return /^\d+$/.test(text) ? text.padStart(10, '0') : text;
}

/** The same number as it is shown: without the leading zeros. */
export const shortAccount = (value: unknown): string => accountKey(value).replace(/^0+(?=\d)/, '');

export interface SetId { SETCLASS: string; SUBCLASS: string; SETNAME: string }
export interface SetNode extends SetId { LINEID: string; SUBSETCLS: string; SUBSETSCLS: string; SUBSETNAME: string; SEQNR?: number | null }
export interface SetLeaf extends SetId { VALSIGN?: string; VALFROM: string; VALTO?: string }
export interface SetRows { headers: SetId[]; texts: (SetId & { DESCRIPT?: string })[]; nodes: SetNode[]; leaves: SetLeaf[] }
export interface CostGroupSetting { set?: string; subclass?: string }

export type GroupsState = 'READY' | 'NOT_SET' | 'NOT_FOUND' | 'AMBIGUOUS';
export interface Group { code: string; name: string; order: number }
export const SEVERAL = 'SEVERAL';

const id = (set: SetId): string => JSON.stringify([set.SETCLASS, set.SUBCLASS, set.SETNAME]);

/** The group of each cost element. An element in two groups gets SEVERAL, so that nothing is counted twice. */
export function costGroups(rows: SetRows, setting: CostGroupSetting = {}): { state: GroupsState; of: (element: string) => Group | null } {
  const none = (state: GroupsState) => ({ state, of: () => null });
  if (!setting.set) return none('NOT_SET');
  const tops = rows.headers.filter((set) => set.SETNAME === setting.set && (!setting.subclass || set.SUBCLASS === setting.subclass));
  if (!tops.length) return none('NOT_FOUND');
  if (tops.length > 1) return none('AMBIGUOUS');

  const children = new Map<string, SetNode[]>();
  for (const node of rows.nodes) {
    const list = children.get(id(node));
    if (list) list.push(node); else children.set(id(node), [node]);
  }
  for (const list of children.values()) list.sort((a, b) => (Number(a.SEQNR ?? 0) - Number(b.SEQNR ?? 0)) || String(a.LINEID).localeCompare(String(b.LINEID)));
  const leaves = new Map<string, SetLeaf[]>();
  for (const leaf of rows.leaves) {
    const list = leaves.get(id(leaf));
    if (list) list.push(leaf); else leaves.set(id(leaf), [leaf]);
  }
  const names = new Map(rows.texts.map((text) => [id(text), text.DESCRIPT ?? '']));
  const child = (node: SetNode): SetId => ({ SETCLASS: node.SUBSETCLS, SUBCLASS: node.SUBSETSCLS, SETNAME: node.SUBSETNAME });

  const groups = (children.get(id(tops[0])) ?? []).map((node, order) => {
    const root = child(node);
    const ranges: SetLeaf[] = [];
    const seen = new Set<string>(); // a set that is reached twice, or that holds itself, is read once
    const walk = (set: SetId): void => {
      if (seen.has(id(set))) return;
      seen.add(id(set));
      ranges.push(...(leaves.get(id(set)) ?? []));
      for (const next of children.get(id(set)) ?? []) walk(child(next));
    };
    walk(root);
    return { code: root.SETNAME, name: names.get(id(root)) || root.SETNAME, order, ranges };
  });

  const within = (key: string, leaf: SetLeaf): boolean => key >= accountKey(leaf.VALFROM) && key <= accountKey(leaf.VALTO || leaf.VALFROM);
  return {
    state: 'READY',
    of(element) {
      const key = accountKey(element);
      const found = groups.filter((group) => group.ranges.some((leaf) => leaf.VALSIGN !== 'E' && within(key, leaf))
        && !group.ranges.some((leaf) => leaf.VALSIGN === 'E' && within(key, leaf)));
      if (!found.length) return null;
      if (found.length === 1) return { code: found[0].code, name: found[0].name, order: found[0].order };
      return { code: SEVERAL, name: found.map((group) => group.name).join(' + '), order: groups.length };
    },
  };
}
