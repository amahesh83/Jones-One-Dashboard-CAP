using { jod.mart } from '../db/mart';

@path    : 'down-payment-chains'
@requires: 'DASH_Viewer'
@impl    : './dpc-service.ts'
service DpcService {
  @readonly entity Coverage as projection on mart.DpcCoverage;
  @readonly entity Groups as projection on mart.DpcGroups;
  @readonly entity Chains as projection on mart.DpcChains;
  @readonly entity GroupKeys as projection on mart.DpcGroupKeys;
  @readonly entity ChainKeys as projection on mart.DpcChainKeys;

  function exportCoverage(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportChains(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate DpcService.Coverage with @(
  jod.export.measure   : 'down-payment-chains',
  jod.export.view      : 'Down-payment chain publication coverage',
  jod.export.definition: 'Verified source row counts and the selected period and Certified running-total windows.',
  jod.export.file      : 'down-payment-chain-coverage',
  jod.export.order     : ['company_code'],
  jod.export.columns   : ['company_code', 'period_from', 'period_through', 'running_from', 'running_through',
    'chain_rows', 'document_rows', 'segment_rows']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  chain_rows @jod.number: true;
  document_rows @jod.number: true;
  segment_rows @jod.number: true;
};

annotate DpcService.Groups with @(
  jod.export.measure   : 'down-payment-chains',
  jod.export.view      : 'Down-payment chain totals by company and document currency',
  jod.export.definition: 'Period amounts and Certified running total are separate. FI reconciliation is diagnostic: the raw FI line and the adjusted view (raw less the listed segments of zeroed chains) are shown, the verdict is judged on the adjusted view, and missing controls stay unavailable.',
  jod.export.file      : 'down-payment-chain-groups',
  jod.export.order     : ['company_code', 'currency'],
  jod.export.columns   : ['company_code', 'currency', 'certified_period', 'certified_running_total', 'awaiting_release',
    'released', 'payable', 'retention_held', 'paid', 'still_to_pay', 'reconciliation_verdict', 'awaiting_ledger',
    'awaiting_control', 'awaiting_difference', 'awaiting_verdict', 'awaiting_adjustment', 'awaiting_adjusted_control',
    'awaiting_adjusted_difference', 'awaiting_adjusted_verdict', 'retention_ledger', 'retention_control',
    'retention_difference', 'retention_verdict', 'retention_adjustment', 'retention_adjusted_control',
    'retention_adjusted_difference', 'retention_adjusted_verdict', 'contributing_row_keys']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  certified_period @jod.currency: 'currency';
  certified_running_total @jod.currency: 'currency';
  awaiting_release @jod.currency: 'currency';
  released @jod.currency: 'currency';
  payable @jod.currency: 'currency';
  retention_held @jod.currency: 'currency';
  paid @jod.currency: 'currency';
  still_to_pay @jod.currency: 'currency';
  awaiting_ledger @jod.currency: 'currency';
  awaiting_control @jod.currency: 'currency';
  awaiting_difference @jod.currency: 'currency';
  awaiting_adjustment @jod.currency: 'currency';
  awaiting_adjusted_control @jod.currency: 'currency';
  awaiting_adjusted_difference @jod.currency: 'currency';
  retention_ledger @jod.currency: 'currency';
  retention_control @jod.currency: 'currency';
  retention_difference @jod.currency: 'currency';
  retention_adjustment @jod.currency: 'currency';
  retention_adjusted_control @jod.currency: 'currency';
  retention_adjusted_difference @jod.currency: 'currency';
};

annotate DpcService.Chains with @(
  jod.export.measure   : 'down-payment-chains',
  jod.export.view      : 'Down-payment chain details',
  jod.export.definition: 'Seven signed period measures, a separate Certified running total, flags and contributing segment keys, per chain and document currency.',
  jod.export.file      : 'down-payment-chains',
  jod.export.order     : ['company_code', 'currency', 'chain_id'],
  jod.export.columns   : ['company_code', 'currency', 'chain_id', 'purchase_order', 'purchase_order_item', 'vendor_code', 'vendor_name', 'flags',
    'certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable', 'retention_held',
    'paid', 'still_to_pay', 'contributing_row_keys']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  vendor_name @jod.name: true;
  certified_period @jod.currency: 'currency';
  certified_running_total @jod.currency: 'currency';
  awaiting_release @jod.currency: 'currency';
  released @jod.currency: 'currency';
  payable @jod.currency: 'currency';
  retention_held @jod.currency: 'currency';
  paid @jod.currency: 'currency';
  still_to_pay @jod.currency: 'currency';
};
