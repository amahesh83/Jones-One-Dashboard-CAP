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

function textFor(rows: readonly SapTextRow[], kind: DescriptionKind, code: string, language: string): string | null {
  const matches = rows.filter((row) => row.kind === kind && row.code === code && row.language === language);
  if (matches.length !== 1) return null;
  const text = matches[0].text.trim();
  return text.length === 0 ? null : text;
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
  const fallback = workspaceLanguage === englishLanguage ? null : textFor(rows, kind, code, englishLanguage);
  const description = localized ?? fallback;
  const language = localized ? workspaceLanguage : fallback ? englishLanguage : null;
  return {
    kind,
    code,
    description,
    language,
    status: description ? 'available' : 'unavailable',
    label: description ? `${code} — ${description}` : `${code} (Description unavailable)`,
  };
}
