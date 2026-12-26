using { jod.mart } from '../db/mart';

// Possible recoverable money: possible duplicate supplier invoices and unused supplier credits and advances, for
// Finance to check. Document currency only; no conversion and no export.
@path    : 'recoverable-money'
@requires: 'DASH_Viewer'
@impl    : './recoverable-money-service.ts'
service RecoverableMoneyService {
  @readonly entity Coverage as projection on mart.RecoverableCoverage;
  @readonly entity Totals as projection on mart.RecoverableTotals;
  @readonly entity Duplicates as projection on mart.RecoverableDuplicates;
  @readonly entity Credits as projection on mart.RecoverableCredits;
  @readonly entity Advances as projection on mart.RecoverableAdvances;
}

annotate RecoverableMoneyService.Coverage {
  version                       @jod.number: true;
  duplicate_window_days         @jod.number: true;
  source_items                  @jod.number: true;
  items_after_as_of             @jod.number: true;
  normal_items                  @jod.number: true;
  special_gl_items              @jod.number: true;
  excluded_no_supplier          @jod.number: true;
  duplicate_docs_no_reference   @jod.number: true;
  duplicate_docs_reversal_linked @jod.number: true;
  duplicate_docs_non_positive   @jod.number: true;
  duplicate_docs_mixed          @jod.number: true;
  duplicate_groups              @jod.number: true;
  duplicate_documents           @jod.number: true;
  credit_items                  @jod.number: true;
  advance_items                 @jod.number: true;
}

annotate RecoverableMoneyService.Totals {
  version     @jod.number: true;
  amount_text @jod.currency: 'currency';
  item_count  @jod.number: true;
}

annotate RecoverableMoneyService.Duplicates {
  version          @jod.number: true;
  group_no         @jod.number: true;
  document_amount  @jod.currency: 'currency';
  duplicate_amount @jod.currency: 'currency';
  document_count   @jod.number: true;
}

annotate RecoverableMoneyService.Credits {
  version    @jod.number: true;
  amount_text @jod.currency: 'currency';
}

annotate RecoverableMoneyService.Advances {
  version    @jod.number: true;
  amount_text @jod.currency: 'currency';
}
