//! The master password, for systems without Touch ID or Windows Hello.
//!
//! The password is hashed with Argon2id into a key that encrypts the saved logins.
//! Neither the password nor the key is stored: a password is right if the file opens.
use crate::{i18n::Problem, state::write_private};
use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    KeyInit, XChaCha20Poly1305, XNonce,
    aead::{Aead, Payload},
};
use std::{fs, path::PathBuf};
use zeroize::Zeroizing;

const MAGIC: &[u8; 4] = b"SCV1";
const SALT: usize = 16;
const NONCE: usize = 24;
const HEADER: usize = MAGIC.len() + SALT;
pub const MIN_LENGTH: usize = 8;

type Result<T> = std::result::Result<T, Problem>;

pub struct PasswordVault {
    path: PathBuf,
    salt: [u8; SALT],
    key: Zeroizing<[u8; 32]>,
}

impl PasswordVault {
    pub fn create(path: PathBuf, password: &str) -> Result<Self> {
        if password.chars().count() < MIN_LENGTH {
            return Err(Problem::with("shell.too_short", &[("count", &MIN_LENGTH.to_string())]));
        }
        let mut salt = [0; SALT];
        random(&mut salt)?;
        let vault = Self { path, salt, key: derive(password, &salt)? };
        vault.write(b"[]")?;
        Ok(vault)
    }

    pub fn open(path: PathBuf, password: &str) -> Result<Self> {
        let file = fs::read(&path).map_err(|e| Problem::from(e.to_string()))?;
        let salt = file
            .strip_prefix(MAGIC)
            .and_then(|rest| rest.first_chunk::<SALT>())
            .ok_or_else(|| Problem::new("problem.damaged"))?;
        let vault = Self { path, salt: *salt, key: derive(password, salt)? };
        vault.decrypt(&file).ok_or_else(|| Problem::new("problem.wrong_password"))?;
        Ok(vault)
    }

    pub fn read(&self) -> Result<Zeroizing<Vec<u8>>> {
        let file = fs::read(&self.path).map_err(|e| Problem::from(e.to_string()))?;
        self.decrypt(&file).ok_or_else(|| Problem::new("problem.damaged"))
    }

    pub fn write(&self, plaintext: &[u8]) -> Result<()> {
        write_private(&self.path, &self.seal(plaintext)?).map_err(|e| Problem::from(e.to_string()))
    }

    /// Encrypts something else under the same password.
    pub fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>> {
        let mut nonce = [0; NONCE];
        random(&mut nonce)?;
        let mut file = [MAGIC.as_slice(), &self.salt].concat();
        let ciphertext = self
            .cipher()
            .encrypt(&XNonce::from(nonce), Payload { msg: plaintext, aad: &file })
            .map_err(|e| Problem::from(e.to_string()))?;
        file.extend(nonce);
        file.extend(ciphertext);
        Ok(file)
    }

    pub fn decrypt(&self, file: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
        let (header, rest) = file.split_at_checked(HEADER)?;
        let (nonce, ciphertext) = rest.split_first_chunk::<NONCE>()?;
        self.cipher()
            .decrypt(&XNonce::from(*nonce), Payload { msg: ciphertext, aad: header })
            .ok()
            .map(Zeroizing::new)
    }

    fn cipher(&self) -> XChaCha20Poly1305 {
        XChaCha20Poly1305::new((&*self.key).into())
    }
}

pub fn random(bytes: &mut [u8]) -> Result<()> {
    getrandom::fill(bytes).map_err(|e| Problem::from(e.to_string()))
}

/// 64 MiB and 3 passes: a fraction of a second here, expensive to guess in bulk.
fn derive(password: &str, salt: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    let params = Params::new(64 * 1024, 3, 1, Some(32)).map_err(|e| Problem::from(e.to_string()))?;
    let mut key = Zeroizing::new([0; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut *key)
        .map_err(|e| Problem::from(e.to_string()))?;
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_with_the_right_password() {
        let dir = std::env::temp_dir().join(format!("social-centre-vault-{}", std::process::id()));
        let path = dir.join("vault.bin");
        assert!(PasswordVault::create(path.clone(), "krótkie").is_err());

        let vault = PasswordVault::create(path.clone(), "zażółć gęślą").unwrap();
        vault.write(b"tajne dane").unwrap();
        let file = fs::read(&path).unwrap();
        assert!(!file.windows(5).any(|w| w == b"tajne"));

        let opened = PasswordVault::open(path.clone(), "zażółć gęślą").unwrap();
        assert_eq!(opened.read().unwrap().as_slice(), b"tajne dane");
        let error = PasswordVault::open(path.clone(), "zazolc gesla").err().unwrap();
        assert_eq!(error, Problem::new("problem.wrong_password"));

        // Any change to the file is detected.
        let mut damaged = file;
        *damaged.last_mut().unwrap() ^= 1;
        fs::write(&path, damaged).unwrap();
        assert!(opened.read().is_err());
        fs::write(&path, b"SCV1").unwrap();
        assert!(PasswordVault::open(path, "zażółć gęślą").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    /// Written by version 0.1.0. A new version of the libraries must not lock anyone out of their logins.
    #[test]
    fn opens_what_an_earlier_version_has_written() {
        let hex = [
            "5343563106b798eea58824b8add62445febf04d111c8a023b9e2538ce9840cef9231acab9e19c0ac4f8874dfb3d26a09",
            "80ef52dddfc40401d3fb52f25efc209b113bbd5d724c",
        ]
        .concat();
        let file: Vec<u8> = (0..hex.len()).step_by(2).map(|at| u8::from_str_radix(&hex[at..at + 2], 16).unwrap()).collect();
        let path = std::env::temp_dir().join(format!("social-centre-old-vault-{}", std::process::id()));
        fs::write(&path, file).unwrap();
        let vault = PasswordVault::open(path.clone(), "zażółć gęślą").unwrap();
        assert_eq!(vault.read().unwrap().as_slice(), b"dawne dane");
        fs::remove_file(path).unwrap();
    }
}
