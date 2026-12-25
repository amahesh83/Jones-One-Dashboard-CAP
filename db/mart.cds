// MART: what screens read. A load goes live only as a checked version, by moving one pointer.
// Nothing here is ever deleted, so rolling back is moving the pointer back.
using { jod.core } from './core';

namespace jod.mart;

// One staged batch of a measure. Only status 'checked' can ever go live.
@assert.unique.load: [measure, load_id]
entity Versions {
  key measure   : String(20);
  key version   : Integer;
      load_id   : String(36) not null;
      status    : String(7) not null; // checked or failed
      problem   : String(500) not null;
      staged_at : Timestamp not null;
}

// A version's control totals by company, posting month and currency.
entity ControlTotals {
  key measure      : String(20);
  key version      : Integer;
  key company_code : String(4);
  key period       : String(7);
  key basis        : String(8);
  key currency     : String(3);
      lines        : Integer not null;
      total        : Decimal(28, 6) not null;
}

// One row per measure: the live version, and the one that was live before it.
entity Active {
  key measure    : String(20);
      version    : Integer not null;
      previous   : Integer;
      changed_at : Timestamp not null;
}

// Every move of a measure's live pointer, in order: a publish pushes a version, a rollback pops it, so the
// versions a rollback can reach are the ones left below the live one. Written only by publishMeasure and
// rollbackMeasure, in the transaction that moves the pointer. Nothing here is ever deleted.
entity ActiveHistory {
  key measure : String(20);
  key seq     : Integer;
      version : Integer not null; // the version that is live after the move
      action  : String(11) not null; // published or rolled-back
      at      : Timestamp not null;
}

@jod.measure: 'invoiced'
view InvoiceLines as
  select from core.InvoiceLines as line
  inner join Versions as batch
    on batch.load_id = line.load_id and batch.measure = 'invoiced' and batch.status = 'checked'
  {
    key batch.version,
    key line.company_code,
    key line.document_key,
    key line.line_key,
        line.posting_date,
        line.origin,
        line.event_kind,
        line.net_document,
        line.currency_document,
        line.net_local,
        line.currency_local,
        line.reversal_document,
        line.reversal_line
  };

// Whether a version's EUR figures may be shown, for each rate type: ready, incomplete (lines without a rate) or failed
// (a check did not hold; EUR is held back, the other views are not). A version with no row here was built without EUR.
entity EurStatus {
  key measure   : String(20);
  key version   : Integer;
  key rate_type : String(4);
      state     : String(10) not null;
      reason    : String(200) not null;
}

// Group currency EUR (decision 37): each line once per rate type. A reader is held to the administrator's type
// (srv/scoped-service.ts, srv/export.ts). An amount that is null has no rate; it is never zero.
@jod.measure: 'invoiced'
view InvoiceLinesEur as
  select from core.InvoiceLines as line
  inner join Versions as batch
    on batch.load_id = line.load_id and batch.measure = 'invoiced' and batch.status = 'checked'
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'invoiced' and used.rate_type = 'EURX'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_eurx_reason is null
  {
    key batch.version,
    key line.company_code,
    key line.document_key,
    key line.line_key,
    key 'EURX' as rate_type : String(4),
        line.posting_date,
        line.origin,
        line.event_kind,
        line.eur_eurx as amount_eur,
        'EUR' as currency : String(3),
        case when line.eur_eurx is null then 'missing_rate' when line.eur_eurx_reason = 'no_rate_needed' then 'no_rate_needed'
          else 'converted' end as eur_status : String(14),
        case when line.eur_eurx is null then line.eur_eurx_reason end as missing_reason : String(20),
        line.eur_original as original_amount,
        line.eur_original_currency as original_currency,
        line.eur_date,
        line.eur_date_source,
        used.rate,
        used.valid_from as rate_valid_from,
        used.used_type as rate_type_used,
        used.direction as rate_direction,
        used.factor_from as rate_factor_from,
        used.factor_to as rate_factor_to
  }
  union all
  select from core.InvoiceLines as line
  inner join Versions as batch
    on batch.load_id = line.load_id and batch.measure = 'invoiced' and batch.status = 'checked'
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'invoiced' and used.rate_type = 'M'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_m_reason is null
  {
    key batch.version,
    key line.company_code,
    key line.document_key,
    key line.line_key,
    key 'M' as rate_type : String(4),
        line.posting_date,
        line.origin,
        line.event_kind,
        line.eur_m as amount_eur,
        'EUR' as currency : String(3),
        case when line.eur_m is null then 'missing_rate' when line.eur_m_reason = 'no_rate_needed' then 'no_rate_needed'
          else 'converted' end as eur_status : String(14),
        case when line.eur_m is null then line.eur_m_reason end as missing_reason : String(20),
        line.eur_original as original_amount,
        line.eur_original_currency as original_currency,
        line.eur_date,
        line.eur_date_source,
        used.rate,
        used.valid_from as rate_valid_from,
        used.used_type as rate_type_used,
        used.direction as rate_direction,
        used.factor_from as rate_factor_from,
        used.factor_to as rate_factor_to
  }
  union all
  select from core.InvoiceLines as line
  inner join Versions as batch
    on batch.load_id = line.load_id and batch.measure = 'invoiced' and batch.status = 'checked'
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'invoiced' and used.rate_type = 'P'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_p_reason is null
  {
    key batch.version,
    key line.company_code,
    key line.document_key,
    key line.line_key,
    key 'P' as rate_type : String(4),
        line.posting_date,
        line.origin,
        line.event_kind,
        line.eur_p as amount_eur,
        'EUR' as currency : String(3),
        case when line.eur_p is null then 'missing_rate' when line.eur_p_reason = 'no_rate_needed' then 'no_rate_needed'
          else 'converted' end as eur_status : String(14),
        case when line.eur_p is null then line.eur_p_reason end as missing_reason : String(20),
        line.eur_original as original_amount,
        line.eur_original_currency as original_currency,
        line.eur_date,
        line.eur_date_source,
        used.rate,
        used.valid_from as rate_valid_from,
        used.used_type as rate_type_used,
        used.direction as rate_direction,
        used.factor_from as rate_factor_from,
        used.factor_to as rate_factor_to
  };
