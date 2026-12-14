// One row per table per load: the timing log the owner asked for (14 Dec 2026, rule 6) and the count check.
// A failed load never gets a `jod.raw.Loads` row, so nothing can build or stage on it; its log rows stay as evidence.
namespace jod.load;

entity LoadLog {
  key load_id     : String(36);
  key table_name  : String(30);
      started_at  : Timestamp not null;
      finished_at : Timestamp not null;
      seconds     : Decimal(9, 1);
      slices      : Integer;
      retries     : Integer;
      source_rows : Integer;   // what the source said for the same filter, summed over slices
      loaded_rows : Integer;   // what RAW holds after the table is done (after trimming)
      trimmed_rows: Integer;   // fetched because a slice was wider than the key set, then removed
      status      : String(8) not null;   // ok | failed
      note        : String(500);
}
