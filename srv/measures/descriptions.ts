/** Stable-code labels for master and customizing descriptions.
 *
 * This module only resolves text rows already loaded by the application. The SAP table/field
 * mappings and the workspace-language-to-SAP-language conversion belong to the evidence-backed
 * loader; keeping them out of this resolver prevents guessed joins or language codes.
 */
export const DESCRIPTION_KINDS = [
  'company',
  'plant',
  'purchasing-organization',
  'purchasing-group',
  'document-type',
  'item-category',
  'material',
  'material-group',
] as const;

export type DescriptionKind = typeof DESCRIPTION_KINDS[number];

export interface SapTextRow {
  readonly kind: DescriptionKind;
  readonly code: string;
  /** SAP language key, resolved from the workspace language by the trusted loader. */
  readonly language: string;
  readonly text: string;
}

export interface DescriptionLabel {
  readonly kind: DescriptionKind;
  readonly code: string;
  readonly description: string | null;
  readonly language: string | null;
  readonly status: 'available' | 'unavailable';
  readonly label: string;
}

type TextLookup =
  | { readonly status: 'missing' }
  | { readonly status: 'ambiguous' }
  | { readonly status: 'found'; readonly text: string };

function textFor(rows: readonly SapTextRow[], kind: DescriptionKind, code: string, language: string): TextLookup {
  const matches = rows.filter((row) => row.kind === kind && row.code === code && row.language === language);
  if (matches.length > 1) return { status: 'ambiguous' };
  if (matches.length === 0) return { status: 'missing' };
  const text = matches[0].text.trim();
  return text.length === 0 ? { status: 'missing' } : { status: 'found', text };
}

/**
 * Prefer the workspace SAP-language text, then the supplied English SAP-language key.
 * Duplicate rows and blank text fail closed to a code-only unavailable label.
 */
export function resolveDescription(
  kind: DescriptionKind,
  code: string,
  rows: readonly SapTextRow[],
  workspaceLanguage: string,
  englishLanguage: string,
): DescriptionLabel {
  if (typeof code !== 'string' || code.length === 0) throw new Error('A stable code is required');
  if (!workspaceLanguage || !englishLanguage) throw new Error('Workspace and English language keys are required');

  const localized = textFor(rows, kind, code, workspaceLanguage);
  // Ambiguity is a data-quality failure, not a missing translation: do not mask it with English.
  const fallback = localized.status === 'missing' && workspaceLanguage !== englishLanguage
    ? textFor(rows, kind, code, englishLanguage)
    : { status: 'missing' } as const;
  const selected = localized.status === 'found' ? localized
    : localized.status === 'ambiguous' ? localized : fallback;
  const description = selected.status === 'found' ? selected.text : null;
  const language = localized.status === 'found' ? workspaceLanguage
    : localized.status === 'ambiguous' ? null
      : fallback.status === 'found' ? englishLanguage : null;
  return {
    kind,
    code,
    description,
    language,
    status: description ? 'available' : 'unavailable',
    label: description ? `${code} — ${description}` : `${code} (Description unavailable)`,
  };
}
