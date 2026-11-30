//! Shared timestamp rendering and due-date parsing.
//!
//! `DATETIME(6)` columns decode to [`PrimitiveDateTime`] (UTC wall clock,
//! server session pinned to `+00:00`) and every value reaches the API through
//! [`format_timestamp`] — one choke point for the frozen wire shape
//! `YYYY-MM-DDTHH:MM:SS.ffffffZ`. Due-date input goes through the single
//! [`parse_due_date`] helper shared by validation and the card handlers, so a
//! delta in accepted syntax is made in exactly one place.

use time::{
    Date, OffsetDateTime, PrimitiveDateTime, Time, UtcOffset,
    format_description::{FormatItem, well_known::Rfc3339},
    macros::format_description,
};

/// The frozen wire format: micros always present, trailing `Z`.
///
/// `[subsecond digits:6]` is *exactly* six digits — correct for **formatting**
/// (the value is padded/truncated to six), but deliberately NOT used for
/// parsing, where no-fraction and short-fraction inputs must stay accepted.
const WIRE_FORMAT: &[FormatItem<'static>] =
    format_description!("[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:6]Z");
/// Calendar-date-only input (`YYYY-MM-DD`).
const DATE_ONLY: &[FormatItem<'static>] = format_description!("[year]-[month]-[day]");
/// Naive datetime with no fractional part (literal `T` separator only).
const NAIVE: &[FormatItem<'static>] =
    format_description!("[year]-[month]-[day]T[hour]:[minute]:[second]");
/// Naive datetime with a fractional part (`[subsecond]` is one-or-more digits;
/// digits past the ninth are discarded by `time` itself).
const NAIVE_FRACTION: &[FormatItem<'static>] =
    format_description!("[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond]");

/// Render a `DATETIME(6)` (server pinned UTC) as a fixed-shape UTC ISO-8601
/// string: micros always present, trailing `Z`, e.g.
/// `2026-10-11T12:34:56.123456Z`.
pub fn format_timestamp(value: &PrimitiveDateTime) -> String {
    match value.format(WIRE_FORMAT) {
        Ok(rendered) => rendered,
        // A `PrimitiveDateTime` formatted with a compile-time-fixed, valid
        // description cannot fail; no `unwrap`/`expect` outside tests.
        Err(_) => unreachable!("a fixed, valid format_description! cannot fail"),
    }
}

/// Convert any `OffsetDateTime` to the UTC wall clock used by every store
/// before [`format_timestamp`] is called.
///
/// Returns `None` when the UTC wall clock would fall outside the range of
/// [`time::Date`]: `OffsetDateTime::to_offset` **panics** in that case, and a
/// user-supplied RFC 3339 value (`9999-12-31T23:30:00-05:00`, for instance)
/// can reach this code from a request. `checked_to_offset` turns that into a
/// normal validation failure instead of an availability bug.
///
/// Backend-neutral by design: T052's Postgres `TIMESTAMPTZ` columns decode to
/// `OffsetDateTime` over a much wider range than `PrimitiveDateTime`, while
/// MySQL's `DATETIME(6)` and SQLite's UTC-naive TEXT decode to
/// `PrimitiveDateTime`. Normalizing here keeps the `...Z` literal truthful on
/// all four targets and avoids editing exact-type-sensitive call sites such
/// as `.as_ref().map(format_timestamp)` twice.
pub fn to_utc_naive(value: &OffsetDateTime) -> Option<PrimitiveDateTime> {
    let utc = value.checked_to_offset(UtcOffset::UTC)?;
    Some(PrimitiveDateTime::new(utc.date(), utc.time()))
}

/// [`format_timestamp`] for an `OffsetDateTime` (convenience wrapper around
/// [`to_utc_naive`]) with the identical frozen wire shape. `None` when the
/// value cannot be expressed as a UTC wall clock.
pub fn format_offset_timestamp(value: &OffsetDateTime) -> Option<String> {
    to_utc_naive(value).map(|naive| format_timestamp(&naive))
}

/// Parse a validated due-date input into the UTC-naive `DATETIME(6)` value
/// stored in the database.
///
/// Accepted shapes (same set as [`crate::common::validation::validate_due_date`],
/// which delegates here):
///
/// - RFC 3339 with **any** offset → normalized to UTC before extracting the
///   wall clock;
/// - calendar date `YYYY-MM-DD` → midnight;
/// - naive `YYYY-MM-DDTHH:MM:SS[.f]`.
///
/// More than six fractional digits are preserved here (up to `time`'s nine
/// digits); truncation to micros happens in sqlx's MySQL `encode_time`
/// (`nanosecond() / 1000`), never by rounding in this parser.
pub fn parse_due_date(raw: &str) -> Option<PrimitiveDateTime> {
    // `time`'s `Rfc3339` deliberately skips ONE arbitrary separator byte at
    // index 10 (`input.get(1..)` in `parsable.rs`). Guard it so `x`/`_`/`-`
    // cannot silently widen the accepted set; `T`, `t` and a space are the
    // separators the previous parser accepted and are kept.
    let bytes = raw.as_bytes();
    if bytes.len() >= 11
        && matches!(bytes[10], b'T' | b't' | b' ')
        && let Ok(offset) = OffsetDateTime::parse(raw, &Rfc3339)
    {
        return to_utc_naive(&offset);
    }
    if let Ok(date) = Date::parse(raw, DATE_ONLY) {
        return Some(PrimitiveDateTime::new(date, Time::MIDNIGHT));
    }
    if let Ok(value) = PrimitiveDateTime::parse(raw, NAIVE) {
        return Some(value);
    }
    PrimitiveDateTime::parse(raw, NAIVE_FRACTION).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::Month;

    fn fixture() -> PrimitiveDateTime {
        PrimitiveDateTime::new(
            Date::from_calendar_date(2026, Month::October, 11).expect("date"),
            Time::from_hms_micro(12, 34, 56, 123_456).expect("time"),
        )
    }

    #[test]
    fn renders_micros_and_z() {
        assert_eq!(format_timestamp(&fixture()), "2026-10-11T12:34:56.123456Z");
    }

    #[test]
    fn offset_is_normalized_to_utc_before_the_z_literal() {
        // 14:34:56+02:00 is 12:34:56 UTC — the same frozen wire shape.
        let offset =
            OffsetDateTime::parse("2026-10-11T14:34:56.123456+02:00", &Rfc3339).expect("parses");
        assert_eq!(
            format_offset_timestamp(&offset).as_deref(),
            Some("2026-10-11T12:34:56.123456Z")
        );
        assert_eq!(to_utc_naive(&offset), Some(fixture()));
    }

    /// A parseable offset that would push the UTC wall clock past year 9999
    /// must be rejected, not panic (`to_offset` panics; `checked_to_offset`
    /// returns `None`).
    #[test]
    fn offset_conversion_out_of_utc_range_is_not_a_panic() {
        let near_max =
            OffsetDateTime::parse("9999-12-31T23:30:00-05:00", &Rfc3339).expect("parses");
        assert!(to_utc_naive(&near_max).is_none());
        assert!(format_offset_timestamp(&near_max).is_none());
        assert!(parse_due_date("9999-12-31T23:30:00-05:00").is_none());
    }

    #[test]
    fn parse_rfc3339_offsets_to_utc_naive() {
        for (input, expected) in [
            ("2026-10-11T12:34:56Z", "2026-10-11 12:34:56.0"),
            ("2026-10-11T14:34:56+02:00", "2026-10-11 12:34:56.0"),
            ("2026-10-11T07:34:56-05:00", "2026-10-11 12:34:56.0"),
            ("2026-10-11 12:34:56Z", "2026-10-11 12:34:56.0"),
        ] {
            assert_eq!(
                parse_due_date(input).map(|dt| dt.to_string()).as_deref(),
                Some(expected),
                "{input}"
            );
        }
    }

    #[test]
    fn parse_rejects_arbitrary_separators_even_though_rfc3339_would_skip_them() {
        for input in [
            "2026-10-11x12:34:56Z",
            "2026-10-11_12:34:56Z",
            "2026-10-11-12:34:56Z",
        ] {
            assert!(parse_due_date(input).is_none(), "{input}");
        }
    }

    #[test]
    fn parse_keeps_nanos_beyond_micros_for_the_encoder_to_truncate() {
        let parsed = parse_due_date("2026-10-11T12:34:56.123456789Z").expect("parses");
        assert_eq!(parsed.to_string(), "2026-10-11 12:34:56.123456789");
    }
}
