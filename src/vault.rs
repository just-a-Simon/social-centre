//! Imported logins. They are kept as a single encrypted macOS Keychain item and are
//! never written to disk by the app itself.
//!
//! Encrypted rather than hashed: a hash cannot be turned back into the password
//! that a sign-in form needs.
use crate::services::{SERVICES, Service};
use serde::{Deserialize, Serialize};
use std::{error::Error, path::Path};
use url::Url;

const KEYCHAIN_SERVICE: &str = "local.socialcentre.app";
const KEYCHAIN_ACCOUNT: &str = "imported-logins";
const ITEM_NOT_FOUND: i32 = -25300;

// No `Debug`, so a password cannot end up in a log by accident.
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct Login {
    pub host: String,
    pub username: String,
    pub password: String,
}

type Result<T> = std::result::Result<T, Box<dyn Error>>;

pub fn load() -> Result<Vec<Login>> {
    match security_framework::passwords::get_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(error) if error.code() == ITEM_NOT_FOUND => Ok(Vec::new()),
        Err(error) => Err(error.into()),
    }
}

fn store(logins: &[Login]) -> Result<()> {
    let bytes = serde_json::to_vec(logins)?;
    security_framework::passwords::set_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, &bytes)?;
    Ok(())
}

pub fn clear() -> Result<()> {
    match security_framework::passwords::delete_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT)
    {
        Err(error) if error.code() != ITEM_NOT_FOUND => Err(error.into()),
        _ => Ok(()),
    }
}

/// Imports logins for supported services and returns how many the file contained.
pub fn import(path: &Path) -> Result<usize> {
    let imported = parse_csv(&std::fs::read(path)?)?;
    if !imported.is_empty() {
        let mut logins = load()?;
        merge(&mut logins, &imported);
        store(&logins)?;
    }
    Ok(imported.len())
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
        return Err("To nie jest eksport haseł: brakuje kolumn url, username i password.".into());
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
pub fn fill_script(login: &Login, host: &str) -> String {
    include_str!("ui/fill.js")
        .replace("/*ARGS*/", &serde_json::json!([host, login.username, login.password]).to_string())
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
