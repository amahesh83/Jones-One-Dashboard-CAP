// Read-only report: runs the drill-down conditions (srv/open-commitment-detail-check.ts) for every company of the live
// Open Commitment and Commitment Ageing versions, on the app's own database, and says how long they took: P1 to P5 as a
// request checks them, then, for a company that passes them, the line proof of P6 to P8 that its first request starts.
// It only reads. It prints company codes, pass or fail, line counts and milliseconds: never an amount, a currency or a
// document number.
//
//   cf run-task jod-srv --command "node load/detail-check-report.ts" --name detail-check
//
// Exit code: 0 the report was made (a company that fails is a result, not an error), 1 it could not be made.
import { pathToFileURL } from 'node:url';
import cds from '@sap/cds';
import { failedCondition, proveLines } from '../srv/open-commitment-detail-check.ts';
import { activeVersion } from '../srv/publish.ts';

/** Writes one line per company to `print`. False when there is nothing published to check. */
export async function detailCheckReport(db: any, print: (line: string) => void): Promise<boolean> {
  const { SELECT } = (cds as any).ql;
  const live = async (measure: string) => {
    const version = await activeVersion(db, measure);
    if (version === null) return null;
    const [batch] = await db.run(SELECT.from('jod.mart.Versions').where({ measure, version }));
    return { version, load_id: batch.load_id as string };
  };
  const open = await live('open-commitment');
  const ageing = await live('commitment-ageing');
  if (!open) {
    print('Open Commitment is not published: nothing to check');
    return false;
  }
  print(`Open Commitment version ${open.version}, Commitment Ageing version ${ageing?.version ?? 'none'}`);

  // Every basis and currency that either measure shows for a company: one on one side only must be seen too.
  const where = { category: 'PO' };
  const groups = [
    ...await db.run(SELECT.from('jod.mart.OpenCommitmentGroups').columns('company_code', 'basis', 'currency')
      .where({ version: open.version, ...where })),
    ...ageing ? await db.run(SELECT.distinct.from('jod.mart.CommitmentAgeingGroups')
      .columns('company_code', 'basis', 'currency').where({ version: ageing.version, ...where })) : [],
  ];
  const companies = new Map<string, Map<string, any>>();
  for (const group of groups) {
    const own = companies.get(group.company_code) ?? new Map<string, any>();
    companies.set(group.company_code, own.set(`${group.basis} ${group.currency}`, group));
  }

  for (const company_code of [...companies.keys()].sort()) {
    const [stored] = ageing ? await db.run(SELECT.from('jod.core.CommitmentAgeingLines')
      .columns({ func: 'count', args: [{ val: 1 }], as: 'lines' }).where({ load_id: ageing.load_id, company_code })) : [];
    const [coverage] = ageing ? await db.run(SELECT.from('jod.mart.CommitmentAgeingCoverage')
      .columns('included_lines').where({ version: ageing.version, company_code })) : [];
    const failed: string[] = [];
    const times: number[] = [];
    for (const { basis, currency } of companies.get(company_code)!.values()) {
      const at = performance.now();
      const condition = await failedCondition(db, { company_code, basis, currency, ...where, open, ageing });
      times.push(performance.now() - at);
      if (condition) failed.push(condition);
    }
    const result = failed.length
      ? `fail ${[...new Set(failed)].sort().join(' ')} (${failed.length} of ${times.length} checks)`
      : `pass (${times.length} checks)`;
    // As in the app, the line proof is only made for a company that passes P1 to P5.
    let proof = 'proof not run';
    if (!failed.length && ageing) {
      const at = performance.now();
      try {
        const { failed: condition, lines } = await proveLines(db, { company_code, open, ageing });
        proof = `proof ${condition ? `fail ${condition}` : 'pass'}, ${lines} lines read, ${Math.round(performance.now() - at)} ms`;
      } catch (error) {
        // Only the code, and the next company is still tried.
        proof = `proof not finished (${(error as any)?.code ?? 'error'})`;
      }
    }
    print(`${company_code}  ${result}  lines stored ${stored?.lines ?? 0}, published ${coverage?.included_lines ?? 0}  `
      + `ms per check: slowest ${Math.round(Math.max(...times))}, all ${Math.round(times.reduce((a, b) => a + b, 0))}  ${proof}`);
  }
  return true;
}

/** The process entry: the app's own database with the app's own settings, as load/task.ts connects. */
export async function main(): Promise<number> {
  (cds as any).model = (cds as any).compile.for.nodejs(await (cds as any).load('*'));
  const db = await (cds as any).connect.to('db');
  db.model ??= (cds as any).model;
  try {
    return await detailCheckReport(db, (line) => process.stdout.write(`${line}\n`)) ? 0 : 1;
  } finally {
    await db.disconnect?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Only the error's code or name: a database message can carry stored values.
  main().then((code) => process.exit(code), (error) => {
    process.stderr.write(`The report could not be made (${error?.code ?? error?.name ?? 'error'})\n`);
    process.exit(1);
  });
}
