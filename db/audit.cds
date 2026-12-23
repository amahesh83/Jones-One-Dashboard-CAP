namespace jod.audit;

// The visitor book: who asked for what, never what came back. Rows are only ever added.
entity Events {
  key ID          : UUID;
      at          : Timestamp not null;
      user_id     : String(255) not null;
      action      : String(6) not null; // query, export, access (who may use the app) or config (an admin setting)
      subject     : String(255) not null; // <Service>.<Entity or function> read; for access changes, the user changed
      filter      : String(2000); // queries: what was asked, without filtered values for reads of rows (AUD-37)
      filter_hash : String(64);   // exports: SHA-256 of the filter; reads of rows: SHA-256 of the request
      row_count   : Integer;      // exports: rows in the file
      version     : Integer;      // exports: the data version in the file
}
