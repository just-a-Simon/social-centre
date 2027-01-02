//! What the user can switch on and off: adverts, extras of the services and what saves memory. Kept in the state, and
//! here as well, because pages and the engine ask for it in many places.
use crate::services::Service;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    sync::atomic::{AtomicU32, Ordering},
};

#[derive(Clone, Copy, PartialEq, Debug)]
#[repr(u8)]
pub enum Choice {
    /// Adverts of all kinds. For the rare site that does not work without them.
    Ads,
    /// Posts that people were paid for.
    Partners,
    /// Parts of videos on YouTube in which someone reads out an advert. Asks SponsorBlock, so only on request.
    Sponsors,
    /// Shelves of short videos, suggestions, trends and the like.
    Extras,
    /// Videos that start by themselves.
    Autoplay,
    /// Drawing that costs much and shows little.
    Effects,
    /// Pages that nobody looks at.
    Saver,
    /// Encrypted copies of conversations on this computer, to find out what was deleted.
    Archive,
}

/// In the order of the list, with the name in the state and in `shell.html`, and whether it is on at first.
pub const CHOICES: &[(Choice, &str, bool)] = &[
    (Choice::Ads, "ads", true),
    (Choice::Partners, "partners", true),
    (Choice::Sponsors, "sponsors", false),
    (Choice::Extras, "extras", false),
    (Choice::Autoplay, "autoplay", false),
    (Choice::Effects, "effects", true),
    (Choice::Saver, "saver", true),
    (Choice::Archive, "archive", false),
];

const fn bit(choice: Choice) -> u32 {
    1 << choice as u8
}

const fn at_first() -> u32 {
    let (mut bits, mut i) = (0, 0);
    while i < CHOICES.len() {
        if CHOICES[i].2 {
            bits |= bit(CHOICES[i].0);
        }
        i += 1;
    }
    bits
}

static ON: AtomicU32 = AtomicU32::new(at_first());

pub fn is_on(choice: Choice) -> bool {
    ON.load(Ordering::Relaxed) & bit(choice) != 0
}

pub fn find(name: &str) -> Option<(Choice, &'static str)> {
    CHOICES.iter().find(|(_, known, _)| *known == name).map(|&(choice, name, _)| (choice, name))
}

/// Takes over what the user has changed. Names that nobody knows are left out.
pub fn load(changed: &BTreeMap<String, bool>) {
    for (name, on) in changed {
        if let Some((choice, _)) = find(name) {
            set(choice, *on);
        }
    }
}

pub fn set(choice: Choice, on: bool) {
    if on {
        ON.fetch_or(bit(choice), Ordering::Relaxed);
    } else {
        ON.fetch_and(!bit(choice), Ordering::Relaxed);
    }
}

/// Whether pages have to be opened again to notice the change. The saver only decides when they are closed, and the
/// archive only asks them.
pub fn changes_pages(choice: Choice) -> bool {
    !matches!(choice, Choice::Saver | Choice::Archive)
}

/// For the list in `shell.html`.
pub fn all() -> Value {
    CHOICES.iter().map(|&(choice, name, _)| json!([name, is_on(choice)])).collect()
}

/// The script that makes the pages of `service` lighter, if anything is to be done. Chats stay as they are.
pub fn page_script(service: &Service) -> Option<String> {
    let [extras, autoplay, effects] = [Choice::Extras, Choice::Autoplay, Choice::Effects].map(is_on);
    let wanted = json!({ "extras": extras, "still": autoplay, "plain": effects });
    (!service.is_chat() && (extras || autoplay || effects))
        .then(|| include_str!("ui/lighter.js").replace("/*WANTED*/{}", &wanted.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_choice_has_a_name_and_a_bit_of_its_own() {
        let all = CHOICES.iter().fold(0, |bits, (choice, ..)| bits | bit(*choice));
        assert_eq!(all.count_ones() as usize, CHOICES.len());
        for &(choice, name, _) in CHOICES {
            assert_eq!(find(name), Some((choice, name)));
        }
        assert_eq!(find("nothing"), None);
    }

    /// Asking another company about what someone watches is for them to decide.
    #[test]
    fn nobody_is_asked_about_videos_unless_the_user_wants_it() {
        assert_eq!(at_first() & bit(Choice::Sponsors), 0);
        assert_ne!(at_first() & bit(Choice::Ads), 0);
    }
}
