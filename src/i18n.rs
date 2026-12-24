//! Everything the user reads, in every language of the app.
//!
//! The texts are in `i18n/<tag>.json`. American English is the source: it is used when the system
//! speaks no language of ours, and for any text that a translation lacks.
//!
//! No text puts a number next to a noun: "Imported logins: 5", not "5 logins". So no language
//! needs its own rules for the plural.
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fmt,
    sync::{
        OnceLock,
        atomic::{AtomicUsize, Ordering::Relaxed},
    },
};

type Catalog = BTreeMap<String, BTreeMap<String, String>>;

pub struct Language {
    /// Also the name of the file and what `state.json` keeps.
    pub tag: &'static str,
    /// In the language itself.
    pub name: &'static str,
    source: &'static str,
    catalog: OnceLock<Catalog>,
}

macro_rules! languages {
    ($($tag:literal $name:literal,)*) => {
        [$(Language {
            tag: $tag,
            name: $name,
            source: include_str!(concat!("i18n/", $tag, ".json")),
            catalog: OnceLock::new(),
        }),*]
    };
}

/// American English, then by name: Latin, Greek, Cyrillic, Armenian and Georgian letters.
/// `STATES` in the tests says which country needs which. None is written from right to left.
pub static LANGUAGES: [Language; 44] = languages! {
    "en-US" "English (US)",
    "az" "Azərbaycanca",
    "bs" "Bosanski",
    "ca" "Català",
    "cs" "Čeština",
    "cnr" "Crnogorski",
    "da" "Dansk",
    "de" "Deutsch",
    "et" "Eesti",
    "es" "Español",
    "fr" "Français",
    "ga" "Gaeilge",
    "hr" "Hrvatski",
    "is" "Íslenska",
    "it" "Italiano",
    "lv" "Latviešu",
    "lb" "Lëtzebuergesch",
    "lt" "Lietuvių",
    "hu" "Magyar",
    "mt" "Malti",
    "nl" "Nederlands",
    "nb" "Norsk bokmål",
    "nn" "Norsk nynorsk",
    "pl" "Polski",
    "pt-PT" "Português",
    "ro" "Română",
    "rm" "Rumantsch",
    "sq" "Shqip",
    "sk" "Slovenčina",
    "sl" "Slovenščina",
    "sr-Latn" "Srpski (latinica)",
    "fi" "Suomi",
    "sv" "Svenska",
    "tr" "Türkçe",
    "el" "Ελληνικά",
    "be" "Беларуская",
    "bg" "Български",
    "kk" "Қазақша",
    "mk" "Македонски",
    "ru" "Русский",
    "sr-Cyrl" "Српски (ћирилица)",
    "uk" "Українська",
    "hy" "Հայերեն",
    "ka" "ქართული",
};

/// Index of the language in use.
static CURRENT: AtomicUsize = AtomicUsize::new(0);

pub fn current() -> &'static Language {
    &LANGUAGES[CURRENT.load(Relaxed)]
}

pub fn set(language: &'static Language) {
    let index = LANGUAGES.iter().position(|l| l.tag == language.tag);
    CURRENT.store(index.expect("there are no other languages"), Relaxed);
}

pub fn find(tag: &str) -> Option<&'static Language> {
    LANGUAGES.iter().find(|language| language.tag == tag)
}

/// The first language of the system that we have, or American English.
pub fn from_system(preferred: &[String]) -> &'static Language {
    preferred.iter().find_map(|tag| closest(tag)).unwrap_or(&LANGUAGES[0])
}

/// Our language for a name such as "de-AT", "sr-Latn-RS" or, on Linux, "sr_RS.UTF-8@latin".
fn closest(name: &str) -> Option<&'static Language> {
    let name = name.to_ascii_lowercase().replace('_', "-");
    let latin = name.ends_with("@latin");
    let name = name.split(['.', '@']).next().unwrap_or_default();
    let mut parts = name.split('-');
    let language = parts.next().unwrap_or_default();
    let rest: Vec<&str> = parts.collect();
    let tag = match language {
        "en" => "en-US",
        "pt" => "pt-PT",
        // Older names, and Norwegian that does not say which.
        "no" => "nb",
        "mo" => "ro",
        "sh" => "sr-Latn",
        // Swiss German is written as German.
        "gsw" => "de",
        // Without a script, the usual one of the country counts.
        "sr" if latin || rest.contains(&"latn") => "sr-Latn",
        "sr" if !rest.contains(&"cyrl") && rest.iter().any(|part| ["me", "ro", "tr"].contains(part)) => "sr-Latn",
        "sr" => "sr-Cyrl",
        other => other,
    };
    find(tag)
}

impl Language {
    fn catalog(&self) -> &Catalog {
        self.catalog.get_or_init(|| {
            let mut catalog = parse(LANGUAGES[0].source);
            for (section, texts) in parse(self.source) {
                catalog.entry(section).or_default().extend(texts);
            }
            catalog
        })
    }

    /// The text for a key such as "menu.back".
    fn text(&'static self, key: &'static str) -> &'static str {
        let text = key.split_once('.').and_then(|(section, name)| self.catalog().get(section)?.get(name));
        text.map_or(key, String::as_str)
    }

    fn fill(&'static self, key: &'static str, values: &[(&str, &str)]) -> String {
        insert(self.text(key), values)
    }

    /// What a page needs to show the texts of one section.
    fn section(&self, name: &str) -> Value {
        json!({ "language": self.tag, "texts": self.catalog().get(name) })
    }
}

fn parse(source: &str) -> Catalog {
    serde_json::from_str(source).expect("the tests read every catalog")
}

/// Puts values in place of "{name}". They may contain braces themselves.
fn insert(text: &str, values: &[(&str, &str)]) -> String {
    let mut parts = text.split('{');
    let mut result = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let value = part.split_once('}').and_then(|(name, rest)| {
            values.iter().find(|(known, _)| *known == name).map(|(_, value)| (value, rest))
        });
        match value {
            Some((value, rest)) => result.extend([value, rest]),
            None => result.extend(["{", part]),
        }
    }
    result
}

pub fn text(key: &'static str) -> &'static str {
    current().text(key)
}

pub fn fill(key: &'static str, values: &[(&str, &str)]) -> String {
    current().fill(key, values)
}

pub fn section(name: &str) -> Value {
    current().section(name)
}

/// Something that went wrong, in words for the user and in English for the log.
#[derive(Clone, Debug, PartialEq)]
pub struct Problem {
    pub shown: String,
    pub logged: String,
}

impl Problem {
    pub fn new(key: &'static str) -> Self {
        Self::with(key, &[])
    }

    pub fn with(key: &'static str, values: &[(&str, &str)]) -> Self {
        Self { shown: fill(key, values), logged: LANGUAGES[0].fill(key, values) }
    }
}

/// What the system says itself is not translated.
impl From<String> for Problem {
    fn from(text: String) -> Self {
        Self { shown: text.clone(), logged: text }
    }
}

impl From<Box<dyn std::error::Error>> for Problem {
    fn from(error: Box<dyn std::error::Error>) -> Self {
        match error.downcast::<Problem>() {
            Ok(problem) => *problem,
            Err(error) => error.to_string().into(),
        }
    }
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(&self.shown)
    }
}

impl std::error::Error for Problem {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{collections::BTreeSet, fs, path::Path};

    /// Official languages of the whole state, for every member of the Council of Europe and for
    /// Belarus, Kazakhstan, Kosovo, Russia and the Vatican. Languages that are official only in a
    /// part of a country (such as Basque, Welsh or Sámi) are not here, and neither is Latin, which
    /// belongs to the Holy See and not to the Vatican State.
    const STATES: &[(&str, &[&str])] = &[
        ("Albania", &["sq"]),
        ("Andorra", &["ca"]),
        ("Armenia", &["hy"]),
        ("Austria", &["de"]),
        ("Azerbaijan", &["az"]),
        ("Belarus", &["be", "ru"]),
        ("Belgium", &["nl", "fr", "de"]),
        ("Bosnia and Herzegovina", &["bs", "hr", "sr-Cyrl", "sr-Latn"]),
        ("Bulgaria", &["bg"]),
        ("Croatia", &["hr"]),
        ("Cyprus", &["el", "tr"]),
        ("Czechia", &["cs"]),
        ("Denmark", &["da"]),
        ("Estonia", &["et"]),
        ("Finland", &["fi", "sv"]),
        ("France", &["fr"]),
        ("Georgia", &["ka"]),
        ("Germany", &["de"]),
        ("Greece", &["el"]),
        ("Hungary", &["hu"]),
        ("Iceland", &["is"]),
        ("Ireland", &["ga", "en-US"]),
        ("Italy", &["it"]),
        ("Kazakhstan", &["kk", "ru"]),
        ("Kosovo", &["sq", "sr-Cyrl", "sr-Latn"]),
        ("Latvia", &["lv"]),
        ("Liechtenstein", &["de"]),
        ("Lithuania", &["lt"]),
        ("Luxembourg", &["lb", "fr", "de"]),
        ("Malta", &["mt", "en-US"]),
        ("Moldova", &["ro"]),
        ("Monaco", &["fr"]),
        ("Montenegro", &["cnr"]),
        ("Netherlands", &["nl"]),
        ("North Macedonia", &["mk", "sq"]),
        ("Norway", &["nb", "nn"]),
        ("Poland", &["pl"]),
        ("Portugal", &["pt-PT"]),
        ("Romania", &["ro"]),
        ("Russia", &["ru"]),
        ("San Marino", &["it"]),
        ("Serbia", &["sr-Cyrl", "sr-Latn"]),
        ("Slovakia", &["sk"]),
        ("Slovenia", &["sl"]),
        ("Spain", &["es"]),
        ("Sweden", &["sv"]),
        ("Switzerland", &["de", "fr", "it", "rm"]),
        ("Turkey", &["tr"]),
        ("Ukraine", &["uk"]),
        ("United Kingdom", &["en-US"]),
        ("Vatican", &["it"]),
    ];

    fn placeholders(text: &str) -> BTreeSet<&str> {
        text.split('{').skip(1).map(|part| part.split_once('}').expect("a closing brace").0).collect()
    }

    /// The texts of one file, without the ones that American English lends.
    fn own(language: &Language) -> BTreeMap<String, String> {
        let flat = |(section, texts): (String, BTreeMap<String, String>)| {
            texts.into_iter().map(move |(name, text)| (format!("{section}.{name}"), text))
        };
        parse(language.source).into_iter().flat_map(flat).collect()
    }

    #[test]
    fn every_state_has_its_languages() {
        let needed: BTreeSet<_> = STATES.iter().flat_map(|(_, tags)| *tags).copied().collect();
        let ours: BTreeSet<_> = LANGUAGES.iter().map(|language| language.tag).collect();
        assert_eq!(needed, ours);
        let names: BTreeSet<_> = LANGUAGES.iter().map(|language| language.name).collect();
        assert_eq!(names.len(), LANGUAGES.len());
        let files = fs::read_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/i18n")).unwrap().count();
        assert_eq!(files, LANGUAGES.len());
    }

    #[test]
    fn every_language_has_every_text() {
        let source = own(&LANGUAGES[0]);
        for language in &LANGUAGES {
            let texts = own(language);
            assert!(texts.keys().eq(source.keys()), "{}: other keys than en-US", language.tag);
            for (key, text) in &texts {
                let place = format!("{} {key}: {text}", language.tag);
                assert_eq!(placeholders(text), placeholders(&source[key]), "{place}");
                assert!(!text.is_empty() && text.trim() == text, "{place}");
                // It would underline a letter in the menus of Windows and Linux.
                assert!(!key.starts_with("menu.") || !text.contains('&'), "{place}");
                assert!(!text.contains(['<', '\n', '\u{fffd}']), "{place}");
                // The end of a sentence tells whether a translation has lost something.
                for end in ['…', '?'] {
                    assert_eq!(ends_with(text, end), ends_with(&source[key], end), "{place}");
                }
            }
        }
    }

    fn ends_with(text: &str, end: char) -> bool {
        // Greek writes ";" and Armenian "՞" inside the word.
        text.ends_with(end) || (end == '?' && (text.ends_with(';') || text.contains('՞')))
    }

    /// See the top of this file.
    #[test]
    fn no_number_needs_a_plural() {
        for language in &LANGUAGES {
            for (key, text) in own(language).iter().filter(|(_, text)| text.contains("{count}")) {
                let (before, after) = text.split_once("{count}").unwrap();
                assert!(before.trim_end().ends_with(':'), "{} {key}: {text}", language.tag);
                assert!(after.is_empty() || after.starts_with('.'), "{} {key}: {text}", language.tag);
            }
        }
    }

    /// Each language uses its own alphabet, so nothing has landed in the wrong file.
    #[test]
    fn languages_use_their_own_letters() {
        for language in &LANGUAGES {
            let letters = match language.tag {
                "el" => 'Ͱ'..='Ͽ',
                "be" | "bg" | "kk" | "mk" | "ru" | "sr-Cyrl" | "uk" => 'Ѐ'..='ӿ',
                "hy" => '԰'..='֏',
                "ka" => 'ა'..='ჿ',
                // Up to the "ə" of Azerbaijani.
                _ => 'A'..='ə',
            };
            for (key, text) in own(language).iter().filter(|(key, _)| *key != "dialog.ok") {
                assert!(text.chars().any(|c| letters.contains(&c)), "{} {key}: {text}", language.tag);
                let foreign = |c: char| c.is_alphabetic() && !c.is_ascii() && !letters.contains(&c);
                assert!(!text.chars().any(foreign), "{} {key}: {text}", language.tag);
            }
        }
    }

    /// Both ways: a key that is used exists, and one that exists is used.
    #[test]
    fn the_app_uses_exactly_these_texts() {
        fn read(folder: &Path, all: &mut String) {
            for entry in fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    read(&path, all);
                } else if path.extension().is_some_and(|e| e == "rs" || e == "js" || e == "html") {
                    all.push_str(&fs::read_to_string(path).unwrap());
                }
            }
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut code = String::new();
        read(&root.join("src"), &mut code);
        let source = own(&LANGUAGES[0]);
        let sections: BTreeSet<&str> = source.keys().map(|key| key.split_once('.').unwrap().0).collect();
        let is_name = |word: &str| !word.is_empty() && word.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        let quoted: BTreeSet<&str> = code
            .split('"')
            .filter(|text| text.split_once('.').is_some_and(|(section, name)| sections.contains(section) && is_name(name)))
            .collect();
        for key in quoted.iter().filter(|text| **text != "messenger.com") {
            assert!(source.contains_key(*key), "{key} has no text");
        }
        let words: BTreeSet<&str> = code.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).collect();
        for key in source.keys() {
            let used = match key.split_once('.').unwrap() {
                // For the packages of macOS and Linux.
                ("package" | "permission", _) => true,
                // Pages name only the text. `tests/ui` checks the other way round.
                ("shell" | "messenger" | "loading", name) => words.contains(name),
                _ => quoted.contains(key.as_str()),
            };
            assert!(used, "{key} is not used");
        }
    }

    #[test]
    fn follows_the_system() {
        let tag = |names: &[&str]| from_system(&names.iter().map(|n| n.to_string()).collect::<Vec<_>>()).tag;
        for (system, ours) in [
            ("de-AT", "de"), ("de_CH.UTF-8", "de"), ("gsw-CH", "de"), ("pl", "pl"), ("PL-pl", "pl"),
            ("en-GB", "en-US"), ("pt-BR", "pt-PT"), ("fr-BE", "fr"), ("ca-ES-valencia", "ca"),
            ("nb-NO", "nb"), ("nn_NO.UTF-8", "nn"), ("no", "nb"), ("ro-MD", "ro"), ("mo", "ro"),
            ("sr", "sr-Cyrl"), ("sr-RS", "sr-Cyrl"), ("sr_RS.UTF-8", "sr-Cyrl"), ("sr_RS.UTF-8@latin", "sr-Latn"),
            ("sr_RS@latin", "sr-Latn"), ("sr-Latn-RS", "sr-Latn"), ("sr-Cyrl-ME", "sr-Cyrl"), ("sr-ME", "sr-Latn"),
            ("sh", "sr-Latn"), ("cnr-ME", "cnr"), ("az-Latn-AZ", "az"), ("kk-KZ", "kk"), ("be_BY.UTF-8", "be"),
        ] {
            assert_eq!(tag(&[system]), ours, "{system}");
        }
        for language in &LANGUAGES {
            assert_eq!(tag(&[language.tag]), language.tag);
        }
        // The next one that we have, or American English.
        assert_eq!(tag(&["ja-JP", "eu-ES", "es-ES", "fr"]), "es");
        for unknown in [&["ja-JP"][..], &["C"], &[""], &["-"], &["плохо"], &[]] {
            assert_eq!(tag(unknown), "en-US", "{unknown:?}");
        }
    }

    #[test]
    fn a_missing_text_is_in_english() {
        static PARTIAL: Language =
            Language { tag: "xx", name: "", source: r#"{"menu":{"back":"kcaB"}}"#, catalog: OnceLock::new() };
        assert_eq!(PARTIAL.text("menu.back"), "kcaB");
        assert_eq!(PARTIAL.text("menu.forward"), "Forward");
        assert_eq!(PARTIAL.section("loading")["texts"]["page"], "Loading page");
    }

    #[test]
    fn values_are_only_text() {
        assert_eq!(insert("{a} and {b}.", &[("a", "{b}"), ("b", "2")]), "{b} and 2.");
        assert_eq!(insert("{unknown} {", &[("a", "1")]), "{unknown} {");
    }

    #[test]
    fn the_log_stays_in_english() {
        let problem = Problem::with("problem.data_left", &[("count", "3")]);
        assert_eq!(problem.logged, "site data left: 3");
        let boxed: Box<dyn std::error::Error> = problem.clone().into();
        assert_eq!(Problem::from(boxed), problem);
        assert_eq!(Problem::from("denied".to_owned()).logged, "denied");
    }

    /// The table in the package script has to know every language with a name of its own on Linux.
    #[test]
    fn packages_have_every_language() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("scripts");
        for script in ["macos.sh", "linux-package.sh"] {
            assert!(fs::read_to_string(root.join(script)).unwrap().contains("src/i18n/*.json"), "{script}");
        }
    }
}
