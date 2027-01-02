//! Imported logins, always encrypted at rest: by the operating system where the app
//! unlocks natively (Keychain, DPAPI), otherwise with the master password.
//!
//! Encrypted rather than hashed: a hash cannot be turned back into the password
//! that a sign-in form needs.
use crate::{
    i18n::Problem,
    password::{PasswordVault, random},
    platform::{self, Secret},
    services::{SERVICES, Service},
    state::write_private,
};
use serde::{Deserialize, Serialize};
use std::{error::Error, path::Path};
use url::Url;
use zeroize::{Zeroize, Zeroizing};

// No `Debug`, so a password cannot end up in a log by accident.
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct Login {
    pub host: String,
    pub username: String,
    pub password: String,
}

/// Leaves no decrypted password behind in memory.
impl Drop for Login {
    fn drop(&mut self) {
        self.password.zeroize();
    }
}

type Result<T> = std::result::Result<T, Box<dyn Error>>;

/// In the place of the key once the archive was deleted.
const NO_KEY: &[u8] = b"none";

/// Exists only while the app is unlocked.
pub enum Vault {
    System,
    Password(PasswordVault),
}

impl Vault {
    pub fn load(&self) -> Result<Vec<Login>> {
        let bytes = match self {
            Vault::System => platform::load_secret(Secret::Logins)?.map(Zeroizing::new),
            Vault::Password(vault) => Some(vault.read()?),
        };
        Ok(match bytes {
            Some(bytes) => parse_saved(&bytes)?,
            None => Vec::new(),
        })
    }

    fn store(&self, logins: &[Login]) -> Result<()> {
        let bytes = Zeroizing::new(serde_json::to_vec(logins)?);
        match self {
            Vault::System => platform::store_secret(Secret::Logins, &bytes)?,
            Vault::Password(vault) => vault.write(&bytes)?,
        }
        Ok(())
    }

    pub fn clear(&self) -> Result<()> {
        self.store(&[])
    }

    /// The key of the copies of conversations, which is made at the first use. `file` is for where the system keeps none.
    pub fn archive_key(&self, file: &Path) -> Result<Zeroizing<[u8; 32]>> {
        let damaged = || Box::<dyn Error>::from(Problem::new("problem.damaged"));
        let known = match self {
            Vault::System => platform::load_secret(Secret::Archive)?.map(Zeroizing::new),
            Vault::Password(vault) => match std::fs::read(file) {
                Ok(sealed) => Some(vault.decrypt(&sealed).ok_or_else(damaged)?),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => return Err(error.into()),
            },
        };
        let mut key = Zeroizing::new([0; 32]);
        if let Some(known) = known.filter(|known| known.as_slice() != NO_KEY) {
            *key = known.as_slice().try_into().map_err(|_| damaged())?;
            return Ok(key);
        }
        random(&mut *key)?;
        match self {
            Vault::System => platform::store_secret(Secret::Archive, &*key)?,
            Vault::Password(vault) => write_private(file, &vault.seal(&*key)?)?,
        }
        Ok(key)
    }

    /// Without its key, whatever is left of the archive on the disk can never be read again.
    pub fn forget_archive_key(&self) -> Result<()> {
        // With a password, the key is a file of the archive itself.
        if matches!(self, Vault::System) { platform::store_secret(Secret::Archive, NO_KEY) } else { Ok(()) }
    }

    /// Imports logins for supported services and returns how many the file contained.
    pub fn import(&self, path: &Path) -> Result<usize> {
        let imported = parse_csv(&Zeroizing::new(std::fs::read(path)?))?;
        if !imported.is_empty() {
            let mut logins = self.load()?;
            merge(&mut logins, &imported);
            self.store(&logins)?;
        }
        Ok(imported.len())
    }
}

fn parse_saved(bytes: &[u8]) -> Result<Vec<Login>> {
    serde_json::from_slice(bytes).map_err(|error| {
        // Only the place: the message itself may quote a password.
        let logged = format!("{:?}, line {}, column {}", error.classify(), error.line(), error.column());
        Problem { logged, ..Problem::new("problem.damaged") }.into()
    })
}

/// Reads exports from Chrome, Edge, Safari, Apple Passwords and Firefox.
/// Logins for any other site are dropped.
fn parse_csv(bytes: &[u8]) -> Result<Vec<Login>> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let mut reader = csv::ReaderBuilder::new().flexible(true).from_reader(bytes);
    let headers = reader.headers()?.clone();
    let column = |name: &str| headers.iter().position(|h| h.trim().eq_ignore_ascii_case(name));
    let (Some(url), Some(username), Some(password)) =
        (column("url"), column("username"), column("password"))
    else {
        return Err(Problem::new("problem.not_passwords").into());
    };
    let mut logins = Vec::new();
    for record in reader.records() {
        let record = record?;
        let field = |index| record.get(index).unwrap_or_default();
        let Some(host) = Url::parse(field(url)).ok().and_then(|u| u.host_str().map(str::to_owned))
        else {
            continue;
        };
        if field(password).is_empty() || !SERVICES.iter().any(|s| s.owns_host(&host)) {
            continue;
        }
        let login = Login {
            host,
            username: field(username).into(),
            password: field(password).into(),
        };
        merge(&mut logins, &[login]);
    }
    Ok(logins)
}

/// Adds logins, replacing the password of an account that is already there.
fn merge(logins: &mut Vec<Login>, new: &[Login]) {
    for login in new {
        logins.retain(|old| {
            old.username != login.username
                || !SERVICES.iter().any(|s| s.owns_host(&old.host) && s.owns_host(&login.host))
        });
        logins.push(login.clone());
    }
}

pub fn for_service<'a>(logins: &'a [Login], service: &Service) -> Vec<&'a Login> {
    logins.iter().filter(|l| service.owns_host(&l.host)).collect()
}

/// Script that fills the visible sign-in fields and evaluates to how many it filled.
/// `host` is checked again inside the page in case it navigated in the meantime.
pub fn fill_script(login: &Login, host: &str) -> Zeroizing<String> {
    let args = serde_json::to_string(&[host, &login.username, &login.password]).map(Zeroizing::new);
    Zeroizing::new(include_str!("ui/fill.js").replace("/*ARGS*/", &args.expect("text is valid JSON")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn service(id: &str) -> &'static Service {
        SERVICES.iter().find(|s| s.id == id).unwrap()
    }

    #[test]
    fn imports_only_supported_services() {
        let chrome = b"name,url,username,password,note\n\
            fb,https://www.facebook.com/login,me@a.test,\"p,\"\"1\",\n\
            bank,https://bank.test/,me,secret,\n\
            fake,https://facebook.com.evil.test/,me,secret,\n\
            app,android://hash@com.instagram.android/,me,secret,\n";
        let logins = parse_csv(chrome).unwrap();
        assert_eq!(logins.len(), 1);
        assert!(logins[0].password == "p,\"1");
        // One account serves both Facebook and Messenger.
        assert_eq!(for_service(&logins, service("messenger")).len(), 1);
        assert_eq!(for_service(&logins, service("facebook")).len(), 1);
        assert_eq!(for_service(&logins, service("x")).len(), 0);
    }

    #[test]
    fn a_damaged_list_is_not_quoted() {
        let error = parse_saved(br#"["hunter2"]"#).err().unwrap();
        let problem = Problem::from(error);
        assert_eq!(problem.logged, "Data, line 1, column 10");
        assert!(!problem.shown.contains("hunter2"));
        assert!(parse_saved(b"[]").unwrap().is_empty());
    }

    #[test]
    fn reads_apple_headers_and_byte_order_mark() {
        let safari = b"\xef\xbb\xbfTitle,URL,Username,Password,Notes,OTPAuth\n\
            X,https://x.com/,me,pw,,\n";
        assert_eq!(parse_csv(safari).unwrap().len(), 1);
        assert!(parse_csv(b"a,b\n1,2\n").is_err());
    }

    #[test]
    fn reimport_replaces_the_password() {
        let row = |host: &str, user: &str, pw: &str| Login {
            host: host.into(),
            username: user.into(),
            password: pw.into(),
        };
        let mut logins = vec![row("twitter.com", "me", "old"), row("tiktok.com", "me", "other")];
        merge(&mut logins, &[row("x.com", "me", "new"), row("x.com", "second", "pw")]);
        assert_eq!(logins.len(), 3);
        assert!(logins.iter().all(|l| l.password != "old"));
    }

    #[test]
    fn script_arguments_are_escaped() {
        let login = Login { host: "x.com".into(), username: "a".into(), password: "\"];x(`".into() };
        assert!(fill_script(&login, "x.com").contains(r#"["x.com","a","\"];x(`"]"#));
    }
}
