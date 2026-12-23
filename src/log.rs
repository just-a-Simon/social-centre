//! What went wrong, for later: `social-centre.log` in the app's data folder, one JSON object
//! per line. Installed apps have no console, so errors printed there would be lost.
//!
//! Never log passwords, user names, messages, page titles or full addresses.
use crate::state;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_BYTES: u64 = 1 << 20;

static LOG: OnceLock<Log> = OnceLock::new();

struct Log {
    path: PathBuf,
    /// Tells apart entries from different runs of the app.
    run_id: String,
    writing: Mutex<()>,
}

pub fn path() -> PathBuf {
    state::data_dir().join("social-centre.log")
}

/// Until this is called, nothing is written; tests rely on that.
pub fn start() {
    let mut id = [0; 4];
    // Without random numbers the runs just cannot be told apart.
    let _ = getrandom::fill(&mut id);
    let run_id = format!("{:08x}", u32::from_le_bytes(id));
    let _ = LOG.set(Log { path: path(), run_id, writing: Mutex::new(()) });
    // The message itself might quote data, the place never does.
    let print = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        error("app.panicked", json!({ "error": info.location().map(ToString::to_string) }));
        print(info);
    }));
}

pub fn info(event: &str, fields: Value) {
    write("INFO", event, fields);
}

pub fn warn(event: &str, fields: Value) {
    write("WARN", event, fields);
}

pub fn error(event: &str, fields: Value) {
    write("ERROR", event, fields);
}

fn write(level: &str, event: &str, fields: Value) {
    let Some(log) = LOG.get() else { return };
    let _writing = log.writing.lock().unwrap_or_else(PoisonError::into_inner);
    // A full disk must not stop the app.
    let _ = append(&log.path, &line(SystemTime::now(), level, event, &log.run_id, fields));
}

fn line(now: SystemTime, level: &str, event: &str, run_id: &str, fields: Value) -> String {
    let mut entry = json!({ "ts": utc(now), "level": level, "event": event, "runId": run_id });
    if let (Value::Object(entry), Value::Object(fields)) = (&mut entry, fields) {
        entry.extend(fields);
    }
    format!("{entry}\n")
}

/// Keeps one older file.
fn append(path: &Path, line: &str) -> io::Result<()> {
    state::create_private_dir(path.parent().expect("the path has a parent"))?;
    if fs::metadata(path).is_ok_and(|file| file.len() >= MAX_BYTES) {
        fs::rename(path, path.with_extension("log.old"))?;
    }
    let mut options = fs::OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(line.as_bytes())
}

/// Like "2026-12-23T20:36:19Z".
fn utc(time: SystemTime) -> String {
    let seconds = time.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let (days, rest) = (seconds / 86400, seconds % 86400);
    // Counting years from March puts the leap day last.
    let shifted = days + 719_468;
    let (era, day) = (shifted / 146_097, shifted % 146_097);
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let day = day - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    let year = era * 400 + year + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest / 60 % 60, rest % 60)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn entries_are_json_lines() {
        let now = UNIX_EPOCH + Duration::from_secs(1_709_210_096);
        let line = line(now, "WARN", "unlock.failed", "0badcafe", json!({ "error": "a\n\"b\"" }));
        assert_eq!(line.matches('\n').count(), 1);
        let entry: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(
            entry,
            json!({ "ts": "2024-02-29T12:34:56Z", "level": "WARN", "event": "unlock.failed",
                    "runId": "0badcafe", "error": "a\n\"b\"" })
        );
    }

    #[test]
    fn dates_are_right() {
        for (seconds, text) in [
            (0, "1970-01-01T00:00:00Z"),
            (951_782_400, "2000-02-29T00:00:00Z"),
            (1_735_689_599, "2024-12-31T23:59:59Z"),
            (1_772_323_200, "2026-03-01T00:00:00Z"),
        ] {
            assert_eq!(utc(UNIX_EPOCH + Duration::from_secs(seconds)), text);
        }
    }

    #[test]
    fn starts_a_new_file_when_the_old_one_is_big() {
        let dir = std::env::temp_dir().join(format!("social-centre-log-{}", std::process::id()));
        let path = dir.join("test.log");
        append(&path, "one\n").unwrap();
        append(&path, "two\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "one\ntwo\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::write(&path, vec![b'x'; MAX_BYTES as usize]).unwrap();
        append(&path, "new\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new\n");
        assert_eq!(fs::metadata(dir.join("test.log.old")).unwrap().len(), MAX_BYTES);
        fs::remove_dir_all(dir).unwrap();
    }
}
