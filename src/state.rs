//! What survives a restart: icons on the bar, active service, last place in each service,
//! theme of the bar, language, window size.
use crate::{
    i18n, log,
    services::{self, DEFAULT_COUNT},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

/// After how many minutes without use the app may lock itself. Zero is never.
pub const AUTO_LOCK: &[u32] = &[0, 5, 15, 30, 60];

/// How large the bar and all that opens from it may be, in percent.
pub const SIZES: &[u32] = &[80, 90, 100, 110, 125, 150];

/// Looks of the bar; `shell.html` draws them.
pub const THEMES: &[&str] = &["classic", "waves"];

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct State {
    pub active: String,
    /// Ids of the services on the bar, first icon first.
    pub order: Vec<String>,
    /// Addresses of the sites on the bar that the user has added.
    pub custom: Vec<String>,
    /// Domains of all sites the user has ever added. Their data is kept, so that taking
    /// one off the bar does not sign the user out.
    pub known_sites: Vec<String>,
    pub theme: String,
    /// One of `SIZES`.
    pub size: u32,
    /// One of `AUTO_LOCK`.
    pub auto_lock: u32,
    /// Only those of `options::CHOICES` that the user has changed.
    pub options: BTreeMap<String, bool>,
    /// Tag of the language that the user has chosen. Without it the app follows the system.
    pub language: Option<String>,
    pub urls: BTreeMap<String, String>,
    /// The size of the window while it does not fill the screen.
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

impl Default for State {
    fn default() -> Self {
        Self {
            active: services::get(0).id.into(),
            order: Vec::new(),
            custom: Vec::new(),
            known_sites: Vec::new(),
            theme: THEMES[0].into(),
            size: 100,
            auto_lock: 0,
            options: BTreeMap::new(),
            language: None,
            urls: BTreeMap::new(),
            width: 1440.0,
            height: 920.0,
            maximized: false,
        }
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

/// Where a damaged state file is kept, so that it can be repaired by hand.
pub fn broken_path(path: &Path) -> PathBuf {
    path.with_extension("json.broken")
}

impl State {
    /// A missing file means starting fresh, and so does a damaged one, which is set aside.
    /// After an error the file is still there and must not be overwritten.
    pub fn load(path: &Path) -> io::Result<Self> {
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(error) => return Err(error),
        };
        let mut state: Self = match serde_json::from_slice(&bytes) {
            Ok(state) => state,
            Err(error) => {
                // Only the place: the message itself may quote an address from the file.
                let place = format!("{:?}, line {}, column {}", error.classify(), error.line(), error.column());
                log::warn("state.load.failed", json!({ "reason": "parse", "error": place }));
                fs::rename(path, broken_path(path))?;
                return Ok(Self::default());
            }
        };
        for address in state.custom.clone() {
            if let Some(index) = services::add_custom(&address) {
                state.adopt(&address, services::get(index).id);
            }
        }
        state.learn_sites();
        // Earlier versions had more themes.
        if !THEMES.contains(&state.theme.as_str()) {
            state.theme = THEMES[0].into();
        }
        if !SIZES.contains(&state.size) {
            state.size = 100;
        }
        if !AUTO_LOCK.contains(&state.auto_lock) {
            state.auto_lock = 0;
        }
        state.language = state.language.filter(|tag| i18n::find(tag).is_some());
        Ok(state)
    }

    /// A site that the user has added, such as web.telegram.org, may have become a service of its own since. It keeps its
    /// place on the bar and its address.
    fn adopt(&mut self, address: &str, id: &str) {
        let Some(old) = services::custom_id(address).filter(|old| old != id) else { return };
        for name in self.order.iter_mut().chain([&mut self.active]).filter(|name| **name == old) {
            *name = id.into();
        }
        if let Some(url) = self.urls.remove(&old) {
            self.urls.insert(id.into(), url);
        }
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        write_private(path, &serde_json::to_vec_pretty(self)?)
    }

    pub fn active_index(&self) -> usize {
        let order = self.order();
        services::find(&self.active).filter(|index| order.contains(index)).unwrap_or(order[0])
    }

    /// Services on the bar, first icon first. Never empty.
    pub fn order(&self) -> Vec<usize> {
        let mut order: Vec<usize> = Vec::new();
        for index in self.order.iter().filter_map(|id| services::find(id)) {
            if !order.contains(&index) {
                order.push(index);
            }
        }
        if order.is_empty() { (0..DEFAULT_COUNT).collect() } else { order }
    }

    /// Also forgets what is only needed for services that have left the bar.
    pub fn set_order(&mut self, order: &[usize]) {
        let on_bar = || order.iter().map(|&index| services::get(index));
        self.order = on_bar().map(|s| s.id.into()).collect();
        self.custom = on_bar().filter(|s| s.is_custom()).map(|s| s.home.into()).collect();
        self.urls.retain(|id, _| on_bar().any(|s| s.id == id));
        self.learn_sites();
    }

    /// Adds the sites on the bar to the known ones.
    fn learn_sites(&mut self) {
        for index in self.order() {
            let site = services::get(index);
            let domain = site.domains[0];
            if site.is_custom() && !self.known_sites.iter().any(|known| known == domain) {
                self.known_sites.push(domain.into());
            }
        }
    }

    /// For a reset: forgets where the user has been. What is on the bar stays.
    pub fn forget_places(&mut self) {
        self.urls.clear();
        self.known_sites.clear();
        self.learn_sites();
    }

    pub fn url_for(&self, index: usize) -> &str {
        let service = services::get(index);
        self.urls
            .get(service.id)
            .map(String::as_str)
            .filter(|url| service.is_restorable(url))
            .unwrap_or(service.home)
    }

    pub fn remember(&mut self, index: usize, url: &str) {
        let service = services::get(index);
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
        let loaded = State::load(&path).unwrap();
        assert_eq!(loaded, state);
        assert_eq!(loaded.url_for(0), "https://www.facebook.com/messages/t/42");
        assert_eq!(loaded.url_for(1), services::get(1).home);
        fs::write(&path, "{broken").unwrap();
        assert_eq!(State::load(&path).unwrap(), State::default());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_damaged_file_is_set_aside() {
        let dir = std::env::temp_dir().join(format!("social-centre-broken-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("state.json");
        assert_eq!(State::load(&path).unwrap(), State::default());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        for damaged in ["", "{broken", r#"{"width":"https://secret.example/"}"#] {
            fs::write(&path, damaged).unwrap();
            assert_eq!(State::load(&path).unwrap(), State::default());
            assert!(!path.exists());
            assert_eq!(fs::read_to_string(broken_path(&path)).unwrap(), damaged);
        }
        // A folder stands in for a file that cannot be read.
        fs::create_dir(&path).unwrap();
        assert!(State::load(&path).is_err());
        assert!(path.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn bar_can_hold_any_services() {
        let mut state = State::default();
        assert_eq!(state.order(), [0, 1, 2, 3, 4]);
        state.remember(1, "https://www.facebook.com/groups/");
        state.set_order(&[7, 0]);
        assert_eq!(state.order(), [7, 0]);
        assert!(state.urls.is_empty());
        assert_eq!(state.active_index(), 0);
        state.active = "facebook".into();
        assert_eq!(state.active_index(), 7);
        state.order = ["x", "gone", "x", "messenger"].map(String::from).into();
        assert_eq!(state.order(), [3, 0]);
        state.order = vec!["gone".into()];
        assert_eq!(state.order(), [0, 1, 2, 3, 4]);
    }

    #[test]
    fn added_sites_survive_a_restart() {
        let path = std::env::temp_dir().join(format!("social-centre-custom-{}.json", std::process::id()));
        let json = r#"{"order":["web:restart.example","x"],"custom":["https://restart.example/a"]}"#;
        fs::write(&path, json).unwrap();
        let state = State::load(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(services::get(state.order()[0]).home, "https://restart.example/a");
        assert_eq!(state.order().len(), 2);
    }

    #[test]
    fn an_added_site_that_is_a_service_now_keeps_its_place() {
        let path = std::env::temp_dir().join(format!("social-centre-adopted-{}.json", std::process::id()));
        let json = r#"{"active":"web:telegram.org","order":["x","web:telegram.org"],"custom":["https://web.telegram.org/k/"],
            "urls":{"web:telegram.org":"https://web.telegram.org/a/"},"size":70}"#;
        fs::write(&path, json).unwrap();
        let state = State::load(&path).unwrap();
        fs::remove_file(&path).unwrap();
        let telegram = services::find("telegram").unwrap();
        assert_eq!((state.order(), state.active_index()), (vec![3, telegram], telegram));
        assert_eq!(state.url_for(telegram), "https://web.telegram.org/a/");
        assert_eq!(state.size, 100);
    }

    #[test]
    fn a_theme_that_is_gone_becomes_the_default() {
        let path = std::env::temp_dir().join(format!("social-centre-theme-{}.json", std::process::id()));
        for (saved, expected) in [("cheese", "classic"), ("waves", "waves")] {
            fs::write(&path, format!(r#"{{"theme":"{saved}"}}"#)).unwrap();
            assert_eq!(State::load(&path).unwrap().theme, expected);
        }
        fs::remove_file(&path).unwrap();
    }

    #[test]
    fn a_language_is_kept_only_once_chosen() {
        let path = std::env::temp_dir().join(format!("social-centre-language-{}.json", std::process::id()));
        // As saved by the last version that did not have `language` yet.
        let old = r#"{"active":"x","order":["messenger","x"],"custom":[],"known_sites":[],"theme":"waves",
            "urls":{"x":"https://x.com/home"},"width":1000.0,"height":700.0}"#;
        fs::write(&path, old).unwrap();
        let mut state = State::load(&path).unwrap();
        assert_eq!((state.language.as_deref(), state.theme.as_str(), state.width), (None, "waves", 1000.0));
        assert_eq!(state.active_index(), 3);
        // Saving other things does not choose a language.
        state.save(&path).unwrap();
        assert_eq!(State::load(&path).unwrap().language, None);
        state.language = Some("ru".into());
        state.save(&path).unwrap();
        assert_eq!(State::load(&path).unwrap(), state);
        fs::write(&path, r#"{"language":"cs","theme":"waves"}"#).unwrap();
        let state = State::load(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!((state.language, state.theme.as_str()), (None, "waves"));
    }

    #[test]
    fn a_site_taken_off_the_bar_is_still_known() {
        let path = std::env::temp_dir().join(format!("social-centre-known-{}.json", std::process::id()));
        // As saved by versions that did not have `known_sites` yet.
        let json = r#"{"order":["web:known.example","x"],"custom":["https://forum.known.example/a"]}"#;
        fs::write(&path, json).unwrap();
        let mut state = State::load(&path).unwrap();
        assert_eq!(state.known_sites, ["known.example"]);
        state.set_order(&[3]);
        assert!(state.custom.is_empty());
        state.save(&path).unwrap();
        let mut state = State::load(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert!(services::is_known_domain("forum.known.example", &state.known_sites));
        assert!(!services::is_known_domain("netflix.com", &state.known_sites));
        state.forget_places();
        assert!(state.known_sites.is_empty());
        state.set_order(&[services::find("web:known.example").unwrap()]);
        state.forget_places();
        assert_eq!(state.known_sites, ["known.example"]);
    }

    #[test]
    fn ignores_a_tampered_url() {
        let mut state = State::default();
        state.urls.insert("x".into(), "https://evil.test/".into());
        assert_eq!(state.url_for(3), services::get(3).home);
    }
}
