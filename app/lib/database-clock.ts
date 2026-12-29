// SQLite stores millisecond ticks, but converting a floating-point Julian day
// can land just below the tick. Round before casting for integer window math.
export const SQL_NOW_MS = "CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER)";
