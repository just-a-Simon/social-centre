//! What survives a restart: active service, last place in each service, window size.
use crate::services::SERVICES;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct State {
    pub active: String,
    pub urls: BTreeMap<String, String>,
    pub width: f64,
    pub height: f64,
}

impl Default for State {
    fn default() -> Self {
        Self { active: SERVICES[0].id.into(), urls: BTreeMap::new(), width: 1440.0, height: 920.0 }
    }
}

/// Per-user data that stays on this computer.
pub fn data_dir() -> PathBuf {
    dirs::data_local_dir().expect("the user has a home folder").join("SocialCentre")
}

pub fn create_private_dir(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(path)
}

/// Readable by the user only. Written to a temporary file first, so a crash cannot
/// leave a half-written one. Windows already keeps the folder private to the user.
pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    create_private_dir(path.parent().expect("the path has a parent"))?;
    let tmp = path.with_extension("tmp");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&tmp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(tmp, path)
}

impl State {
    /// A missing or damaged file just means starting fresh.
    pub fn load(path: &Path) -> Self {
        fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        write_private(path, &serde_json::to_vec_pretty(self)?)
    }

    pub fn active_index(&self) -> usize {
        SERVICES.iter().position(|s| s.id == self.active).unwrap_or(0)
    }

    pub fn url_for(&self, index: usize) -> &str {
        let service = &SERVICES[index];
        self.urls
            .get(service.id)
            .map(String::as_str)
            .filter(|url| service.is_restorable(url))
            .unwrap_or(service.home)
    }

    pub fn remember(&mut self, index: usize, url: &str) {
        let service = &SERVICES[index];
        if service.is_restorable(url) {
            self.urls.insert(service.id.into(), url.into());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn survives_a_restart() {
        let dir = std::env::temp_dir().join(format!("social-centre-test-{}", std::process::id()));
        let path = dir.join("nested/state.json");
        let mut state = State::default();
        state.remember(0, "https://www.facebook.com/messages/t/42");
        state.remember(0, "https://www.facebook.com/login.php");
        state.save(&path).unwrap();
        let loaded = State::load(&path);
        assert_eq!(loaded, state);
        assert_eq!(loaded.url_for(0), "https://www.facebook.com/messages/t/42");
        assert_eq!(loaded.url_for(1), SERVICES[1].home);
        fs::write(&path, "{broken").unwrap();
        assert_eq!(State::load(&path), State::default());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn ignores_a_tampered_url() {
        let mut state = State::default();
        state.urls.insert("x".into(), "https://evil.test/".into());
        assert_eq!(state.url_for(3), SERVICES[3].home);
    }
}
