//! What survives a restart: active service, last place in each service, window size.
use crate::services::SERVICES;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs, io,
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

impl State {
    pub fn path() -> PathBuf {
        PathBuf::from(std::env::var_os("HOME").expect("HOME is not set"))
            .join("Library/Application Support/SocialCentre/state.json")
    }

    /// A missing or damaged file just means starting fresh.
    pub fn load(path: &Path) -> Self {
        fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Written to a temporary file first, so a crash cannot leave a half-written state.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        use std::os::unix::fs::PermissionsExt;
        fs::create_dir_all(path.parent().expect("state path has a parent"))?;
        let tmp = path.with_extension("tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(self)?)?;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600))?;
        fs::rename(tmp, path)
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
