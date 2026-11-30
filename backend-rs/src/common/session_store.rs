//! The session store, **owned in-tree** (`54` Part C §C4).
//!
//! # Why this exists
//!
//! The store used to be `tower-sessions-sqlx-store 0.15`, whose last release
//! was **2025-01-01** and whose dependabot PR to bump sqlx to 0.9 has been
//! **open since 2026-05-21**. It requires `sqlx ^0.8.0` **and**
//! `tower-sessions-core ^0.14.0`, while `tower-sessions 0.15` requires
//! `tower-sessions-core =0.15.0` — so taking **either** dependency major
//! pulled a **second** sqlx / a **second** `tower-sessions-core` into the tree
//! and did not compile. Owning the store in-tree removes that block: it is
//! the reason `sqlx 0.9` and `tower-sessions 0.15` are reachable at all.
//!
//! # What this does NOT change
//!
//! **The on-disk format is byte-identical.** The table is the existing
//! `sessions` table in the **app database** (created by the baseline
//! migration — `migrations/0001_baseline.sql`), with the same DDL:
//! `id CHAR(22)` / `data BLOB` / `expiry_date TIMESTAMP(6)` +
//! `IDX_session_expiry_date`. The payload stays **MessagePack**
//! (`rmp-serde`) and encodes the **whole `Record`** — exactly what the
//! previous store wrote — so a row written before this change still reads.
//! The store never calls `migrate()`: the baseline owns the table (see
//! `30-db-schema.md` deviation 11), and the runbook's step 5(d) schema-drift
//! gate therefore stays green.
//!
//! # Why the store needs no schema name
//!
//! The previous store interpolated a schema name into every statement and
//! defaulted to a `tower_sessions` schema — which is how the store ended up
//! pointing at the wrong database until the 2026-10-19 fix. **This store
//! takes the application's own pool**, so the table is in the pool's
//! database *by construction*: there is no name to get wrong, and no
//! identifier rule to validate at boot.
//!
//! # The expiry conversion
//!
//! `tower-sessions` speaks [`OffsetDateTime`]; the `expiry_date` column is a
//! MySQL `TIMESTAMP(6)`. sqlx encodes `OffsetDateTime` natively (UTC wall
//! clock, microseconds), so the store binds it directly — no conversion
//! bridge and no `AS "col: …"` override on this table. The one conversion
//! this module owns is [`checked_expiry`]: floor the instant to the column's
//! microsecond precision and reject values outside the MySQL `TIMESTAMP`
//! range with a typed [`Error::Backend`].
//!
//! The range predicate is **MySQL-family only** (the 2038 limit does not
//! apply to Postgres `TIMESTAMPTZ` or to SQLite). T052 relocates it into
//! `session_store/mysql.rs` when the store is split per backend; it is kept
//! here for now so T045 stays a single-backend, no-migration change.

use async_trait::async_trait;
use sqlx::{MySqlConnection, MySqlPool};
use time::OffsetDateTime;
use tower_sessions::session::{Id, Record};
use tower_sessions::session_store::{Error, ExpiredDeletion, Result, SessionStore};

/// The session table, in the **app database**.
///
/// The name is fixed by the baseline migration (`migrations/0001_baseline.sql`
/// creates `sessions` in the app database) — the store does not create,
/// migrate or rename it. It is a `const` next to the SQL that uses it so the
/// two cannot drift apart silently.
pub const SESSION_TABLE: &str = "sessions";

/// A session store backed by the application's own MySQL pool.
///
/// Cheap to clone (the pool is `Arc`-interned) — the `SessionManagerLayer`
/// and the expiry sweeper each hold a handle.
#[derive(Clone, Debug)]
pub struct MySqlSessionStore {
    pool: MySqlPool,
}

impl MySqlSessionStore {
    /// Bind the store to `pool`.
    ///
    /// The session table is then reached in **the pool's own database** — the
    /// invariant the 2026-10-19 fix established, now structural rather than
    /// configured.
    pub fn new(pool: MySqlPool) -> Self {
        Self { pool }
    }

    /// The pool this store reads and writes through.
    pub fn pool(&self) -> &MySqlPool {
        &self.pool
    }

    /// Whether a session with this id already exists.
    async fn id_exists(&self, conn: &mut MySqlConnection, id: &Id) -> Result<bool> {
        // MySQL's `EXISTS` is an integer expression (1/0), and sqlx infers
        // it as `i64` — not as a `bool`.
        //
        // `exists!: i64` pins type AND nullability so the scalar type is
        // server-independent: MariaDB 10.6 reports `EXISTS` as a 32-bit `Long`
        // where MySQL 8.4 reports `LongLong` (bare → `i32` vs `i64`). `EXISTS`
        // is never NULL, and sqlx's `i64` decode accepts MariaDB's `Long`
        // (widening `int_decode`; `int_compatible` accepts non-unsigned
        // `Long`), so `!: i64` is safe on both. The explicit alias is
        // REQUIRED: the raw expression contains `?`, which defeats sqlx's
        // column-override parser (it splits the column name at the first
        // `:`/`!`/`?`), so the override must live in an alias.
        let exists: i64 = sqlx::query_scalar!(
            "SELECT EXISTS(SELECT 1 FROM `sessions` WHERE `id` = ?) AS \"exists!: i64\"",
            id.to_string()
        )
        .fetch_one(conn)
        .await
        .map_err(backend_error)?;
        Ok(exists != 0)
    }

    /// Write the record (insert or update), on the given connection.
    async fn save_with_conn(&self, conn: &mut MySqlConnection, record: &Record) -> Result<()> {
        // The payload is the WHOLE `Record`, MessagePack-encoded — the same
        // bytes the previous store wrote, so a row written before this change
        // still reads.
        let payload =
            rmp_serde::to_vec(record).map_err(|error| Error::Encode(error.to_string()))?;
        let expiry_date = checked_expiry(record.expiry_date)?;
        // Portable upsert. The 8.0.19+ row alias (`... VALUES (...) AS new ...
        // new.col`) does NOT parse on MariaDB 10.6 (production), and MySQL
        // deprecates `VALUES(col)` since 8.0.20 — so re-bind the post-insert
        // values as extra placeholders: ONE statement valid on both servers,
        // with no alias and no deprecated function.
        let session_id = record.id.to_string();
        sqlx::query!(
            "INSERT INTO `sessions` (`id`, `data`, `expiry_date`) VALUES (?, ?, ?) \
             ON DUPLICATE KEY UPDATE `data` = ?, `expiry_date` = ?",
            session_id,
            &payload,
            expiry_date,
            &payload,
            expiry_date,
        )
        .execute(conn)
        .await
        .map_err(backend_error)?;
        Ok(())
    }
}

#[async_trait]
impl SessionStore for MySqlSessionStore {
    /// Create the session, resolving an id collision.
    ///
    /// A collision is astronomically unlikely (the id is a random 128-bit
    /// value), but the trait makes the handling the implementer's choice, so
    /// it is handled explicitly: a new id is drawn until the slot is free.
    /// The check and the insert share one transaction, so two concurrent
    /// creates cannot both claim the same id.
    async fn create(&self, record: &mut Record) -> Result<()> {
        // No tx-retry wrapper (T020 audit): the store owns its own
        // id-collision retry loop (a fresh 128-bit id is drawn until the slot
        // is free) — it re-draws the id instead of replaying a failed tx.
        let mut tx = self.pool.begin().await.map_err(backend_error)?;

        while self.id_exists(&mut tx, &record.id).await? {
            record.id = Id::default();
        }
        self.save_with_conn(&mut tx, record).await?;

        tx.commit().await.map_err(backend_error)?;
        Ok(())
    }

    /// Persist an updated session (upsert).
    async fn save(&self, record: &Record) -> Result<()> {
        let mut conn = self.pool.acquire().await.map_err(backend_error)?;
        self.save_with_conn(&mut conn, record).await
    }

    /// Load a session, or `None` if it is unknown **or expired**.
    ///
    /// The expiry is filtered in SQL (`expiry_date > ?`), so an expired row
    /// is never decoded — the row is skipped by the index on
    /// `expiry_date`.
    async fn load(&self, session_id: &Id) -> Result<Option<Record>> {
        let row = sqlx::query!(
            "SELECT `data` FROM `sessions` WHERE `id` = ? AND `expiry_date` > ?",
            session_id.to_string(),
            OffsetDateTime::now_utc(),
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(backend_error)?;

        match row {
            Some(row) => {
                let record = rmp_serde::from_slice(&row.data)
                    .map_err(|error| Error::Decode(error.to_string()))?;
                Ok(Some(record))
            }
            None => Ok(None),
        }
    }

    /// Delete one session — **scoped by id** (never a blanket delete).
    async fn delete(&self, session_id: &Id) -> Result<()> {
        sqlx::query!(
            "DELETE FROM `sessions` WHERE `id` = ?",
            session_id.to_string()
        )
        .execute(&self.pool)
        .await
        .map_err(backend_error)?;
        Ok(())
    }
}

#[async_trait]
impl ExpiredDeletion for MySqlSessionStore {
    /// Delete every **expired** session.
    ///
    /// This is the one statement that is deliberately not scoped by id: it
    /// IS the sweeper (`main.rs` runs it every 60 s). It is scoped by
    /// `expiry_date`, which is the `IDX_session_expiry_date` index — so it
    /// touches only the rows past their expiry, never a live session.
    async fn delete_expired(&self) -> Result<()> {
        sqlx::query!("DELETE FROM `sessions` WHERE `expiry_date` < UTC_TIMESTAMP(6)")
            .execute(&self.pool)
            .await
            .map_err(backend_error)?;
        Ok(())
    }
}

/// `sqlx` failures become backend errors.
///
/// The message is the driver's own text; it never carries the connection
/// string or the password (`sqlx` does not put them in an error's `Display`).
fn backend_error(error: sqlx::Error) -> Error {
    Error::Backend(error.to_string())
}

/// Floor a session expiry to `TIMESTAMP(6)` microseconds and reject values
/// the MySQL family cannot store.
///
/// The old helper's "outside the range of a MySQL TIMESTAMP" error was
/// effectively unreachable (it used `from_timestamp_micros`, whose range is
/// ~±262k years). This one states the real predicate explicitly, in Unix
/// nanoseconds: `1970-01-01 00:00:01` … `2038-01-19 03:14:07.499999` UTC.
/// The upper fraction is the conservative value from the MySQL 8.4 docs
/// (Connector/J uses `.999999`); pinning one value avoids a silent boundary
/// difference between engines.
///
/// **MySQL-family only.** Postgres `TIMESTAMPTZ` and SQLite have no such
/// limit — T052 moves this predicate to `session_store/mysql.rs` rather than
/// imposing the 2038 bound on all four targets.
///
/// The floor formula is the ORIGINAL one: `unix_timestamp() * 1_000_000 +
/// nanosecond() / 1000`. Dividing `unix_timestamp_nanos()` by 1000 would
/// truncate **toward zero**, making pre-1970 expiries one microsecond late.
fn checked_expiry(value: OffsetDateTime) -> Result<OffsetDateTime> {
    /// `1970-01-01T00:00:01Z` in Unix nanoseconds.
    const MYSQL_TIMESTAMP_MIN_NANOS: i128 = 1_000_000_000;
    /// `2038-01-19T03:14:07.499999Z` in Unix nanoseconds (conservative docs bound).
    const MYSQL_TIMESTAMP_MAX_NANOS: i128 = 2_147_483_647_000_000_000 + 499_999_000;

    let nanos = value.unix_timestamp_nanos();
    if !(MYSQL_TIMESTAMP_MIN_NANOS..=MYSQL_TIMESTAMP_MAX_NANOS).contains(&nanos) {
        return Err(Error::Backend(format!(
            "session expiry {value:?} is outside the range of a MySQL TIMESTAMP"
        )));
    }
    Ok(floor_to_micros(value))
}

/// Floor an instant to microsecond precision (the `TIMESTAMP(6)` column's
/// precision). Kept separate from the range predicate so the original floor
/// formula — and its pre-epoch correctness — is directly testable.
fn floor_to_micros(value: OffsetDateTime) -> OffsetDateTime {
    let micros = value.unix_timestamp() * 1_000_000 + i64::from(value.nanosecond() / 1_000);
    // Reconstruction cannot fail (a floored instant stays within the input's
    // own range) and no `unwrap`/`expect` outside tests is permitted; fall
    // back to the original instant defensively.
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(micros) * 1_000).unwrap_or(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::MySqlPool;
    use std::collections::HashMap;

    /// A record with the given expiry (the `Record` fields are public; its
    /// `Data` alias is not, but it is a plain `HashMap`).
    fn record_expiring_at(expiry: OffsetDateTime) -> Record {
        Record {
            id: Id::default(),
            data: HashMap::new(),
            expiry_date: expiry,
        }
    }

    /// An expiry an hour out.
    fn in_an_hour() -> OffsetDateTime {
        OffsetDateTime::now_utc() + time::Duration::hours(1)
    }

    /// In-range instants keep their instant, at microsecond precision.
    #[test]
    fn checked_expiry_keeps_the_instant() {
        let value = OffsetDateTime::from_unix_timestamp(1_700_000_000).expect("valid timestamp");
        let converted = checked_expiry(value).expect("in range");
        assert_eq!(converted.unix_timestamp(), 1_700_000_000);
        assert_eq!(converted.nanosecond(), 0);
    }

    /// Sub-microsecond precision is truncated, not rounded — the same
    /// truncation the previous store's encoding performed.
    #[test]
    fn checked_expiry_truncates_to_microseconds() {
        let value = OffsetDateTime::from_unix_timestamp_nanos(1_700_000_000_123_456_789)
            .expect("valid timestamp");
        let converted = checked_expiry(value).expect("in range");
        assert_eq!(
            converted.nanosecond() / 1_000,
            123_456,
            "nanos are truncated to micros, not rounded"
        );
    }

    /// The floor formula is the one that preserves microsecond precision for
    /// every instant (it adds the sub-second field, never divides a negative
    /// Unix timestamp toward zero). MySQL's lower bound rejects pre-1970
    /// instants at the store boundary, so the formula is tested directly.
    #[test]
    fn floor_to_micros_preserves_subsecond_precision() {
        let value =
            OffsetDateTime::from_unix_timestamp_nanos(1_700_000_000_123_456_789).expect("valid");
        assert_eq!(
            floor_to_micros(value).unix_timestamp_nanos(),
            1_700_000_000_123_456_000
        );
    }

    /// The explicit MySQL `TIMESTAMP(6)` range is enforced on both edges;
    /// the old `from_timestamp_micros`-based guard never did this.
    #[test]
    fn checked_expiry_rejects_out_of_range_instants() {
        for invalid in [
            OffsetDateTime::from_unix_timestamp(0).expect("valid"), // before 00:00:01
            OffsetDateTime::from_unix_timestamp(2_147_483_648).expect("valid"), // after 2038-01-19 03:14:07
            OffsetDateTime::from_unix_timestamp_nanos(2_147_483_647_500_000_000).expect("valid"), // just past the conservative .499999 upper fraction
        ] {
            assert!(
                matches!(checked_expiry(invalid), Err(Error::Backend(_))),
                "out-of-range expiry must produce a typed backend error: {invalid:?}"
            );
        }
        // Just-in-range boundaries are accepted.
        for valid in [
            OffsetDateTime::from_unix_timestamp(1).expect("valid"),
            OffsetDateTime::from_unix_timestamp_nanos(2_147_483_647_499_999_000).expect("valid"),
        ] {
            assert!(
                checked_expiry(valid).is_ok(),
                "in-range expiry must be accepted: {valid:?}"
            );
        }
    }

    /// DB-level persistence check: the column stores micros (truncated), while
    /// the MessagePack blob retains the original nanoseconds. `load()` decodes
    /// the blob, so the round-trip test alone cannot prove column truncation.
    #[sqlx::test(migrations = "./migrations")]
    async fn expiry_is_truncated_in_the_column_not_in_the_blob(pool: MySqlPool) {
        let store = MySqlSessionStore::new(pool.clone());
        // An hour in the FUTURE: `load()` filters expired rows in SQL, so a
        // 2023 fixture would be skipped before the blob could be inspected.
        let nanos = i128::from(OffsetDateTime::now_utc().unix_timestamp() + 3_600) * 1_000_000_000
            + 123_456_789;
        let expiry = OffsetDateTime::from_unix_timestamp_nanos(nanos).expect("valid");
        let mut record = record_expiring_at(expiry);
        store.create(&mut record).await.expect("create");

        // `expiry_date` is a MySQL TIMESTAMP; sqlx decodes it to an
        // `OffsetDateTime` (UTC), NOT a `PrimitiveDateTime` (DATETIME).
        let stored: OffsetDateTime =
            sqlx::query_scalar("SELECT `expiry_date` FROM `sessions` WHERE `id` = ?")
                .bind(record.id.to_string())
                .fetch_one(&pool)
                .await
                .expect("row");
        assert_eq!(
            stored.nanosecond() / 1_000,
            123_456,
            "the column must hold truncated microseconds"
        );
        let loaded = store.load(&record.id).await.expect("load").expect("there");
        assert_eq!(
            loaded.expiry_date.unix_timestamp_nanos(),
            nanos,
            "the blob keeps the original instant"
        );
    }

    /// The table name is the app-database one, and it is a valid identifier
    /// (the baseline migration creates it under exactly this name).
    #[test]
    fn session_table_is_the_app_database_one() {
        assert_eq!(SESSION_TABLE, "sessions");
        assert!(crate::db::is_valid_db_name(SESSION_TABLE));
    }

    /// A stored row round-trips: `create` then `load` returns the record.
    #[sqlx::test(migrations = "./migrations")]
    async fn create_then_load_round_trips(pool: MySqlPool) {
        let store = MySqlSessionStore::new(pool.clone());
        let mut record = record_expiring_at(in_an_hour());
        store.create(&mut record).await.expect("create");

        let loaded = store
            .load(&record.id)
            .await
            .expect("load")
            .expect("the session is there");
        assert_eq!(loaded.id, record.id);
        assert_eq!(loaded.expiry_date, record.expiry_date);
    }

    /// **The payload is byte-identical to what the previous store wrote.**
    ///
    /// The old store encoded `rmp_serde::to_vec(&record)` — the WHOLE
    /// `Record`, MessagePack-encoded. The blob on disk must therefore be
    /// exactly those bytes, so a row written before the swap still reads.
    #[sqlx::test(migrations = "./migrations")]
    async fn the_stored_blob_is_the_previous_store_s_bytes(pool: MySqlPool) {
        let store = MySqlSessionStore::new(pool.clone());
        let mut record = record_expiring_at(in_an_hour());
        store.create(&mut record).await.expect("create");

        let blob: Vec<u8> = sqlx::query_scalar!(
            "SELECT `data` FROM `sessions` WHERE `id` = ?",
            record.id.to_string()
        )
        .fetch_one(&pool)
        .await
        .expect("the row");
        let expected = rmp_serde::to_vec(&record).expect("encode");
        assert_eq!(
            blob, expected,
            "the blob must be the MessagePack encoding of the whole Record"
        );
        // And it decodes back to the same record with a plain decoder — the
        // "a row written before the change still reads" guarantee.
        let decoded: Record = rmp_serde::from_slice(&blob).expect("decode");
        assert_eq!(decoded, record);
    }

    /// An EXPIRED row is never returned — the expiry is filtered in SQL.
    #[sqlx::test(migrations = "./migrations")]
    async fn an_expired_row_is_not_loaded(pool: MySqlPool) {
        let store = MySqlSessionStore::new(pool.clone());
        let mut record = record_expiring_at(OffsetDateTime::now_utc() - time::Duration::hours(1));
        store.create(&mut record).await.expect("create");

        assert!(
            store.load(&record.id).await.expect("load").is_none(),
            "an expired session must not be returned"
        );
    }

    /// `delete` is scoped by id: the other rows survive.
    #[sqlx::test(migrations = "./migrations")]
    async fn delete_is_scoped_by_id(pool: MySqlPool) {
        let store = MySqlSessionStore::new(pool.clone());
        let mut first = record_expiring_at(in_an_hour());
        let mut second = record_expiring_at(in_an_hour());
        store.create(&mut first).await.expect("create");
        store.create(&mut second).await.expect("create");

        store.delete(&first.id).await.expect("delete");

        assert!(store.load(&first.id).await.expect("load").is_none());
        assert!(
            store.load(&second.id).await.expect("load").is_some(),
            "the other session must survive"
        );
    }

    /// The sweeper removes only the EXPIRED rows.
    #[sqlx::test(migrations = "./migrations")]
    async fn delete_expired_removes_only_expired_rows(pool: MySqlPool) {
        let store = MySqlSessionStore::new(pool.clone());
        let mut expired = record_expiring_at(OffsetDateTime::now_utc() - time::Duration::hours(1));
        let mut live = record_expiring_at(in_an_hour());
        store.create(&mut expired).await.expect("create");
        store.create(&mut live).await.expect("create");

        store.delete_expired().await.expect("sweep");

        assert!(store.load(&expired.id).await.expect("load").is_none());
        assert!(
            store.load(&live.id).await.expect("load").is_some(),
            "a live session must survive the sweeper"
        );
    }

    /// `save` upserts: saving the same id twice does not create a second
    /// row, and the payload is replaced.
    #[sqlx::test(migrations = "./migrations")]
    async fn save_upserts_the_same_row(pool: MySqlPool) {
        let store = MySqlSessionStore::new(pool.clone());
        let mut record = record_expiring_at(in_an_hour());
        store.create(&mut record).await.expect("create");

        let mut updated = record.clone();
        updated.expiry_date = in_an_hour() + time::Duration::hours(1);
        store.save(&updated).await.expect("save");

        let count: i64 = sqlx::query_scalar!(
            "SELECT COUNT(*) FROM `sessions` WHERE `id` = ?",
            record.id.to_string()
        )
        .fetch_one(&pool)
        .await
        .expect("count");
        assert_eq!(count, 1, "the upsert must not create a second row");
        let loaded = store.load(&record.id).await.expect("load").expect("there");
        assert_eq!(loaded.expiry_date, updated.expiry_date);
    }

    /// Tripwire: the upsert statement must not use the MySQL-only row alias
    /// (`AS new` / `new.`), which does not parse on MariaDB 10.6. Runs on
    /// every leg so a regression fails CI instead of production login.
    #[test]
    fn upsert_does_not_use_the_mysql_only_row_alias() {
        let source = std::fs::read_to_string("src/common/session_store.rs")
            .expect("session_store source readable");
        // Only the production SQL matters: locate the upsert statement (the
        // `sqlx::query!` whose body contains the `sessions` INSERT) and scan
        // every line of it, including the continuation lines that carry
        // `ON DUPLICATE KEY UPDATE ...`. The test module is ignored because it
        // only names the forbidden forms inside its own assertions.
        let lines: Vec<&str> = source.lines().collect();
        let insert_idx = lines
            .iter()
            .position(|l| l.contains("INSERT INTO `sessions`"))
            .expect("upsert INSERT present");
        // walk back to the opening `sqlx::query!`
        let mut start = insert_idx;
        while start > 0 && !lines[start].contains("sqlx::query!") {
            start -= 1;
        }
        // walk forward to the `.execute(conn)` that closes the statement
        let mut end = insert_idx;
        while end < lines.len() && !lines[end].contains(".execute(conn)") {
            end += 1;
        }
        end = (end + 1).min(lines.len());
        let upsert_lines: Vec<String> = lines[start..end]
            .iter()
            .map(|l| l.split("//").next().unwrap_or("").to_string())
            .collect();
        assert!(
            !upsert_lines.iter().any(|line| line.contains("AS new")),
            "the upsert must not use the MySQL-only `AS new` row alias"
        );
        assert!(
            !upsert_lines.iter().any(|line| line.contains("new.")),
            "the upsert must not reference the `new.` row alias"
        );
    }
}
