import cds from '@sap/cds';
import { listSettings } from './admin-settings.ts';
import { DEFINITIONS } from './rules/definitions.ts';

// The catalogue with the value in force for each existing setting. Who last changed a setting is left out.
export async function catalogue(db: any) {
  const settings = new Map((await listSettings(db)).map((setting) => [setting.name, setting]));
  return DEFINITIONS.map(({ consumers, files, symbols, ...rule }) => {
    const setting = settings.get(rule.id);
    return {
      ...rule, consumer_summary: consumers, consumer_files: files, consumer_symbols: symbols,
      help: setting?.help ?? null, default_value: setting?.default_value ?? null,
      current_value: setting?.value ?? null, is_default: setting?.is_default ?? null,
      search_text: [rule.id, rule.label, rule.area, rule.group, rule.steward, rule.summary].join(' ').toLowerCase(),
    };
  });
}

export default class RulesService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('catalogue', () => catalogue((cds as any).db));
    return super.init();
  }
}
