//! Where copies of conversations are kept: one encrypted file for each, and one for each photo. Not even the names of the
//! files tell whose they are.
use super::Conversation;
use crate::{i18n::Problem, password::random, state::write_private};
use blake2::{Blake2bMac, digest::{Mac, consts::U16}};
use chacha20poly1305::{KeyInit, XChaCha20Poly1305, XNonce, aead::{Aead, Payload}};
use std::{error::Error, fs, io, path::{Path, PathBuf}};
use zeroize::Zeroizing;

const MAGIC: &[u8; 4] = b"SCA1";
const NONCE: usize = 24;
/// The largest photo or video that is kept, in bytes.
pub const LARGEST: usize = 8 * 1024 * 1024;

type Result<T> = std::result::Result<T, Box<dyn Error>>;

pub struct Store {
    dir: PathBuf,
    key: Zeroizing<[u8; 32]>,
}

impl Store {
    pub fn new(dir: PathBuf, key: Zeroizing<[u8; 32]>) -> Self {
        Self { dir, key }
    }

    /// Without the key, nobody can find out whether someone is in the archive by trying their names.
    fn name(&self, kind: &str, of: &[&[u8]]) -> String {
        let mut mac = <Blake2bMac<U16>>::new_from_slice(&*self.key).expect("the key is short enough");
        mac.update(kind.as_bytes());
        for part in of {
            mac.update(&(part.len() as u64).to_le_bytes());
            mac.update(part);
        }
        let name: String = mac.finalize().into_bytes().iter().map(|byte| format!("{byte:02x}")).collect();
        format!("{name}.{kind}")
    }

    fn write(&self, name: &str, plaintext: &[u8]) -> Result<()> {
        let mut nonce = [0; NONCE];
        random(&mut nonce)?;
        // The name belongs to it, so that nobody can swap two files.
        let ciphertext = self.cipher().encrypt(&XNonce::from(nonce), Payload { msg: plaintext, aad: name.as_bytes() })
            .map_err(|error| error.to_string())?;
        Ok(write_private(&self.dir.join(name), &[MAGIC.as_slice(), &nonce, &ciphertext].concat())?)
    }

    fn read(&self, name: &str) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let file = match fs::read(self.dir.join(name)) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let damaged = || Problem::new("problem.damaged");
        let (nonce, ciphertext) = file.strip_prefix(MAGIC).and_then(|rest| rest.split_first_chunk::<NONCE>()).ok_or_else(damaged)?;
        let plaintext = self.cipher().decrypt(&XNonce::from(*nonce), Payload { msg: ciphertext, aad: name.as_bytes() });
        Ok(Some(Zeroizing::new(plaintext.map_err(|_| damaged())?)))
    }

    fn cipher(&self) -> XChaCha20Poly1305 {
        XChaCha20Poly1305::new((&*self.key).into())
    }

    fn talk(&self, service: &str, account: &str, id: &str) -> String {
        self.name("talk", &[service.as_bytes(), account.as_bytes(), id.as_bytes()])
    }

    #[cfg(test)]
    pub fn load(&self, service: &str, account: &str, id: &str) -> Result<Option<Conversation>> {
        Ok(match self.read(&self.talk(service, account, id))? {
            Some(bytes) => Some(serde_json::from_slice(&bytes).map_err(|_| Problem::new("problem.damaged"))?),
            None => None,
        })
    }

    pub fn save(&self, conversation: &Conversation) -> Result<()> {
        let Conversation { service, account, id, .. } = conversation;
        self.write(&self.talk(service, account, id), &Zeroizing::new(serde_json::to_vec(conversation)?))
    }

    /// All that can be read, and how many cannot.
    pub fn all(&self) -> (Vec<Conversation>, usize) {
        let (mut found, mut broken) = (Vec::new(), 0);
        for entry in fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            let Some(name) = entry.file_name().to_str().filter(|name| name.ends_with(".talk")).map(String::from) else { continue };
            match self.read(&name).ok().flatten().and_then(|bytes| serde_json::from_slice(&bytes).ok()) {
                Some(conversation) => found.push(conversation),
                None => broken += 1,
            }
        }
        (found, broken)
    }

    /// Keeps a photo or the like, and gives the name that it has from now on. The same one is kept only once.
    pub fn keep(&self, bytes: &[u8]) -> Result<String> {
        let name = self.name("media", &[bytes]);
        if !self.dir.join(&name).exists() {
            self.write(&name, bytes)?;
        }
        Ok(name)
    }

    pub fn media(&self, name: &str) -> Option<Zeroizing<Vec<u8>>> {
        // It comes from a file, so it may be anything.
        let is_name = name.strip_suffix(".media").is_some_and(|name| name.bytes().all(|byte| byte.is_ascii_hexdigit()));
        if is_name { self.read(name).ok().flatten() } else { None }
    }
}

/// Deletes all copies of conversations.
pub fn forget(dir: &Path) -> io::Result<()> {
    match fs::remove_dir_all(dir) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::{Seen, Snapshot};

    #[test]
    fn nothing_on_the_disk_tells_who_wrote_what() {
        let dir = std::env::temp_dir().join(format!("social-centre-archive-{}", std::process::id()));
        let store = |byte| Store::new(dir.clone(), Zeroizing::new([byte; 32]));
        let mut copy = Conversation::new("messenger", "me", "12345");
        let messages = vec![Seen { text: "Spotkajmy się o piątej".into(), ..Seen::default() }];
        copy.merge(&Snapshot { name: "Anna Nowak".into(), messages, ..Snapshot::default() }, 1, false);
        store(1).save(&copy).unwrap();
        let photo = store(1).keep(b"a photo of Anna").unwrap();
        assert_eq!(store(1).keep(b"a photo of Anna").unwrap(), photo);

        let files: Vec<_> = fs::read_dir(&dir).unwrap().map(|entry| entry.unwrap().path()).collect();
        assert_eq!(files.len(), 2);
        for path in &files {
            let all = [path.file_name().unwrap().to_string_lossy().as_bytes(), &fs::read(path).unwrap()].concat();
            for word in ["Anna", "Spotkajmy", "messenger", "12345"] {
                assert!(!all.windows(word.len()).any(|part| part == word.as_bytes()), "{word} in {path:?}");
            }
        }
        let read = store(1).load("messenger", "me", "12345").unwrap().unwrap();
        assert_eq!((read.name.as_str(), read.records[0].text.as_str()), ("Anna Nowak", "Spotkajmy się o piątej"));
        assert!(store(1).load("messenger", "someone else", "12345").unwrap().is_none());
        assert_eq!(store(1).media(&photo).unwrap().as_slice(), b"a photo of Anna");
        assert!(store(1).media("../state.json").is_none());

        // Another key neither finds nor opens them, and a file that was changed or renamed is no copy.
        assert!(store(2).load("messenger", "me", "12345").unwrap().is_none());
        assert_eq!((store(2).all().0.len(), store(2).all().1), (0, 1));
        let talk = files.iter().find(|path| path.extension().unwrap() == "talk").unwrap();
        fs::copy(talk, dir.join(format!("{}.talk", "0".repeat(32)))).unwrap();
        assert_eq!((store(1).all().0.len(), store(1).all().1), (1, 1));

        forget(&dir).unwrap();
        assert!(!dir.exists());
        forget(&dir).unwrap();
    }
}
