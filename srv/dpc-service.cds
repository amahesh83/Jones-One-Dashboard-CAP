using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

@path    : 'down-payment-chains'
@requires: 'DASH_Viewer'
@impl    : './dpc-service.ts'
service DpcService {
  @readonly entity Coverage as projection on mart.DpcCoverage;
  @readonly entity Groups as projection on mart.DpcGroups;
  @readonly entity Chains as projection on mart.DpcChains;
  @readonly entity GroupKeys as projection on mart.DpcGroupKeys;
  @readonly entity ChainKeys as projection on mart.DpcChainKeys;
  // The groups and chains in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity GroupsEur as projection on mart.DpcGroupsEur;
  @readonly entity ChainsEur as projection on mart.DpcChainsEur;

  // The eight figures of a company, or of all chosen companies (company_code empty), in EUR.
  type ChainFigures {
    company_code : String(4);
    state : String(10);
    lines : Integer;
    lines_without_rate : Integer;
    certified_period : String;
    certified_running_total : String;
    awaiting_release : String;
    released : String;
    payable : String;
    retention_held : String;
    paid : String;
    still_to_pay : String;
  }

  type EurTotals {
    version : Integer;
    not_published : many String;
    figures : many ChainFigures;
    eur : EurFigures; // of the certified amounts of the period: what was not converted and the rates used
  }

  function totalsEur(companies : String, expected_rate_type : String) returns EurTotals;

  function exportCoverage(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportChains(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportGroupsEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportChainsEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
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

annotate DpcService.GroupsEur with @(
  jod.export.measure   : 'down-payment-chains',
  jod.export.view      : 'Down-payment chain totals by company in EUR',
  jod.export.definition: 'Chain figures converted from document currency to EUR at the rate of the period end and added up by company. Chains without a rate are counted and left out of the amounts.',
  jod.export.date_rule : 'period end',
  jod.export.file      : 'down-payment-chain-groups-eur',
  jod.export.order     : ['company_code'],
  jod.export.columns   : ['company_code', 'certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable', 'retention_held', 'paid', 'still_to_pay',
    'currency', 'line_count', 'lines_without_rate', 'eur_status', 'rate_type']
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
  line_count @jod.number: true;
  lines_without_rate @jod.number: true;
};

annotate DpcService.ChainsEur with @(
  jod.export.measure   : 'down-payment-chains',
  jod.export.view      : 'Down-payment chain details in EUR',
  jod.export.definition: 'Chain figures converted from document currency to EUR at the rate of the period end. A chain without a rate has no EUR amount.',
  jod.export.date_rule : 'period end',
  jod.export.file      : 'down-payment-chains-eur',
  jod.export.order     : ['company_code', 'chain_id', 'original_currency'],
  jod.export.columns   : ['company_code', 'chain_id', 'original_currency', 'purchase_order', 'purchase_order_item',
    'vendor_code', 'vendor_name', 'flags', 'certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable', 'retention_held', 'paid', 'still_to_pay',
    'currency', 'eur_status', 'original_amount', 'rate_type', 'eur_date',
    'rate', 'rate_valid_from', 'rate_type_used', 'rate_direction', 'rate_factor_from', 'rate_factor_to']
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
  amount_eur @jod.currency: 'currency';
  original_amount @jod.currency: 'original_currency';
  rate @jod.number: true;
  rate_factor_from @jod.number: true;
  rate_factor_to @jod.number: true;
};
