//! Porting `src/utils/timeHelper.js` (bagian yang dipakai command uji coba).

use chrono::Utc;
use chrono_tz::Asia::Jakarta;

/// Jam dinding WIB format `HH:mm:ss`, sama seperti `getFormattedTime().jam`.
pub fn wib_clock() -> String {
    Utc::now()
        .with_timezone(&Jakarta)
        .format("%H:%M:%S")
        .to_string()
}

/// Uptime format `Xd Xj Xm Xs`, sama seperti `formatUptime` di timeHelper.js:
/// d = hari, j = jam, m = menit, s = detik, bagian nol disembunyikan
/// kecuali detik yang selalu tampil.
pub fn format_uptime(uptime_seconds: f64) -> String {
    let total = uptime_seconds.max(0.0);
    let seconds = (total % 60.0).floor() as u64;
    let minutes = ((total / 60.0) % 60.0).floor() as u64;
    let hours = ((total / 3600.0) % 24.0).floor() as u64;
    let days = (total / 86_400.0).floor() as u64;

    let mut parts = Vec::new();
    if days > 0 {
        parts.push(format!("{days}d"));
    }
    if hours > 0 {
        parts.push(format!("{hours}j"));
    }
    if minutes > 0 {
        parts.push(format!("{minutes}m"));
    }
    parts.push(format!("{seconds}s"));
    parts.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uptime_matches_js_format() {
        assert_eq!(format_uptime(0.0), "0s");
        assert_eq!(format_uptime(45.0), "45s");
        assert_eq!(format_uptime(125.0), "2m 5s");
        assert_eq!(format_uptime(3725.0), "1j 2m 5s");
        assert_eq!(format_uptime(90_061.0), "1d 1j 1m 1s");
    }
}
