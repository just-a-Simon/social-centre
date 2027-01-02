use super::*;

/// Messages of the other person at the times 10:00, 10:01…, without numbers, like those of Messenger.
fn said(texts: &[&str]) -> Vec<Seen> {
    texts.iter().enumerate().map(|(n, text)| Seen { text: text.to_string(), time: format!("10:{n:02}"), ..Seen::default() }).collect()
}

fn page(messages: Vec<Seen>) -> Snapshot {
    Snapshot { session: "one".into(), at_end: true, messages, ..Snapshot::default() }
}

fn without(mut messages: Vec<Seen>, texts: &[&str]) -> Vec<Seen> {
    messages.retain(|seen| !texts.contains(&seen.text.as_str()));
    messages
}

fn numbered(mut messages: Vec<Seen>) -> Vec<Seen> {
    for (n, seen) in messages.iter_mut().enumerate() {
        (seen.id, seen.stamp) = (format!("id{n}"), Some(1000 * n as i64));
    }
    messages
}

/// Two looks, as the app makes them while a conversation is open.
fn look(copy: &mut Conversation, page: &Snapshot) {
    copy.merge(page, 100, false);
    copy.merge(page, 200, false);
}

fn gone(copy: &Conversation) -> Vec<&str> {
    copy.records.iter().filter(|record| record.gone.is_some()).map(|record| record.text.as_str()).collect()
}

fn texts(copy: &Conversation) -> Vec<&str> {
    copy.records.iter().map(|record| record.text.as_str()).collect()
}

const TALK: [&str; 6] = ["Cześć", "Jesteś?", "Tak", "Kupisz chleb?", "Ok", "Dzięki"];

#[test]
fn keeps_each_message_once_and_in_order() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK[..4])));
    look(&mut copy, &page(said(&TALK)));
    // Only the end of it, as after opening the chat again.
    look(&mut copy, &page(said(&TALK)[3..].to_vec()));
    assert_eq!(texts(&copy), TALK);
    assert!(gone(&copy).is_empty());
}

#[test]
fn older_messages_go_before_the_others() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK)[4..].to_vec()));
    look(&mut copy, &page(said(&TALK)));
    assert_eq!(texts(&copy), TALK);
}

#[test]
fn a_deleted_message_stays_in_the_copy() {
    for prepare in [|messages| messages, numbered] {
        let mut copy = Conversation::default();
        let all = prepare(said(&TALK));
        look(&mut copy, &page(all.clone()));
        let left = without(all, &["Jesteś?", "Ok"]);
        // Once may be a page that is just being drawn anew.
        copy.merge(&page(left.clone()), 300, false);
        assert!(gone(&copy).is_empty());
        copy.merge(&page(left), 400, false);
        assert_eq!(gone(&copy), ["Jesteś?", "Ok"]);
        assert_eq!(texts(&copy), TALK);
        assert_eq!(copy.records[1].gone, Some(400));
    }
}

#[test]
fn what_the_page_has_not_loaded_is_not_deleted() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK)));
    // The beginning is not loaded, and here neither is the end.
    look(&mut copy, &Snapshot { at_end: false, ..page(said(&TALK)[2..4].to_vec()) });
    // At the end of what is loaded, which the page takes for the end.
    look(&mut copy, &Snapshot { session: "two".into(), ..page(said(&TALK)[..3].to_vec()) });
    // Something in between is there but not drawn.
    let mut messages = said(&TALK);
    messages[2] = Seen { hole: true, ..Seen::default() };
    look(&mut copy, &page(messages));
    look(&mut copy, &page(Vec::new()));
    assert!(gone(&copy).is_empty(), "{:?}", gone(&copy));
    assert_eq!(texts(&copy), TALK);
}

#[test]
fn the_last_message_can_be_deleted_too() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK)));
    look(&mut copy, &page(said(&TALK)[..5].to_vec()));
    assert_eq!(gone(&copy), ["Dzięki"]);
    // While the app was closed: only a page that was led to the end tells.
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK)));
    let later = Snapshot { session: "two".into(), ..page(said(&TALK)[..4].to_vec()) };
    look(&mut copy, &later);
    assert!(gone(&copy).is_empty());
    copy.merge(&later, 500, true);
    assert_eq!(gone(&copy), ["Ok", "Dzięki"]);
}

#[test]
fn a_message_that_comes_back_was_not_deleted() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK)));
    look(&mut copy, &page(without(said(&TALK), &["Tak"])));
    assert_eq!(gone(&copy), ["Tak"]);
    look(&mut copy, &page(said(&TALK)));
    assert!(gone(&copy).is_empty());
    assert_eq!(texts(&copy), TALK);
}

#[test]
fn a_changed_message_keeps_what_it_said() {
    for prepare in [|messages| messages, numbered] {
        let mut copy = Conversation::default();
        look(&mut copy, &page(prepare(said(&TALK))));
        let mut messages = prepare(said(&TALK));
        messages[3].text = "Kupisz mleko?".into();
        look(&mut copy, &page(messages));
        assert!(gone(&copy).is_empty());
        assert_eq!(copy.records.len(), TALK.len());
        assert_eq!((copy.records[3].text.as_str(), copy.records[3].was[0].text.as_str()), ("Kupisz mleko?", "Kupisz chleb?"));
        assert_eq!(copy.differences(), 1);
    }
}

#[test]
fn a_service_may_say_itself_that_a_message_was_taken_back() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(numbered(said(&TALK))));
    let mut messages = numbered(said(&TALK));
    messages[2] = Seen { removed: true, text: String::new(), ..messages[2].clone() };
    look(&mut copy, &page(messages));
    assert_eq!(gone(&copy), ["Tak"]);
}

#[test]
fn the_same_words_are_told_apart_by_their_neighbours() {
    let many = ["ok", "raz", "ok", "dwa", "ok", "trzy", "ok"];
    let same_time = |texts: &[&str]| said(texts).into_iter().map(|seen| Seen { time: "10:00".into(), ..seen }).collect::<Vec<_>>();
    let mut copy = Conversation::default();
    look(&mut copy, &page(same_time(&many)));
    look(&mut copy, &page(same_time(&many[2..])));
    assert!(gone(&copy).is_empty());
    look(&mut copy, &page(same_time(&["ok", "raz", "ok", "dwa", "trzy", "ok"])));
    assert_eq!(copy.records.iter().position(|record| record.gone.is_some()), Some(4));
}

#[test]
fn two_parts_that_nothing_connects_are_kept_apart() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK[..2])));
    let later: Vec<_> = ["Nowe", "Inne"].iter().map(|text| Seen { text: text.to_string(), time: "20:00".into(), ..Seen::default() }).collect();
    look(&mut copy, &Snapshot { session: "two".into(), ..page(later.clone()) });
    assert_eq!(texts(&copy), ["Cześć", "Jesteś?", "", "Nowe", "Inne"]);
    // Once both are loaded, what was in between is new and nothing is missing.
    let all = [said(&TALK), later].concat();
    look(&mut copy, &page(all));
    assert!(gone(&copy).is_empty());
    assert_eq!(copy.records.iter().filter(|record| !record.hole).count(), 8);
}

#[test]
fn a_message_deleted_before_anyone_opened_it_is_known_from_the_list() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK)));
    assert!(copy.preview("Tajne spotkanie o piątej", "11:00", 300));
    // The list says the same every few seconds, and sometimes what is known already.
    assert!(!copy.preview("Tajne spotkanie o piątej", "11:00", 305) && !copy.preview("Dzięki", "10:05", 310));
    look(&mut copy, &page(said(&TALK)));
    assert_eq!(gone(&copy), ["Tajne spotkanie o piątej"]);
    assert!(copy.records.last().unwrap().preview);
    // One that is there was only waiting to be read.
    let mut copy = Conversation::default();
    look(&mut copy, &page(said(&TALK[..3])));
    copy.preview("Anna: Kupisz chl…", "10:03", 300);
    look(&mut copy, &page(said(&TALK)));
    assert_eq!(texts(&copy), TALK);
    assert!(gone(&copy).is_empty());
}

#[test]
fn photos_and_stickers_are_part_of_a_message() {
    let mut copy = Conversation::default();
    let mut messages = said(&TALK);
    messages[1].media = vec![Shown { kind: Kind::Sticker, src: "blob:1".into() }];
    look(&mut copy, &page(messages.clone()));
    assert_eq!((copy.records[1].media[0].kind, copy.records[1].media[0].src.as_str()), (Kind::Sticker, "blob:1"));
    look(&mut copy, &page(without(messages, &["Jesteś?"])));
    assert_eq!((copy.records[1].media.len(), copy.records[1].gone.is_some()), (1, true));
}

#[test]
fn a_period_begins_with_its_first_message() {
    let mut copy = Conversation::default();
    look(&mut copy, &page(numbered(said(&TALK))));
    assert_eq!((copy.since(0), copy.since(2500), copy.since(99_000)), (0, 3, 6));
}

/// Not chosen by hand: conversations full of the same few words, of which pages show any part, and people delete some.
#[test]
fn only_what_was_deleted_is_ever_reported() {
    let mut seed = 42u64;
    let mut random = |below: usize| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) as usize % below
    };
    let words = ["ok", "tak", "nie", "haha", "idę", "czekaj", "a ty?"];
    let mut found = 0;
    for round in 0..400 {
        let is_numbered = round % 2 == 0;
        let all: Vec<Seen> = (0..40 + random(40))
            .map(|n| Seen {
                id: if is_numbered { format!("id{n}") } else { String::new() },
                text: words[random(words.len())].into(),
                mine: random(2) == 0,
                time: format!("1{}:{:02}", n / 30, n % 30),
                ..Seen::default()
            })
            .collect();
        let mut copy = Conversation::default();
        look(&mut copy, &page(all.clone()));
        assert_eq!(copy.records.len(), all.len());
        let deleted: HashSet<usize> = (0..random(6)).map(|_| random(all.len())).collect();
        for part in 0..3 {
            let start = random(all.len() - 10);
            let end = if random(2) == 0 { all.len() } else { start + 5 + random(all.len() - start - 5) };
            let shown = (start..end).filter(|n| !deleted.contains(n)).map(|n| all[n].clone()).collect();
            look(&mut copy, &Snapshot { at_end: end == all.len(), session: part.to_string(), ..page(shown) });
        }
        copy.merge(&page((0..all.len()).filter(|n| !deleted.contains(n)).map(|n| all[n].clone()).collect()), 900, true);
        let reported: HashSet<usize> = (0..copy.records.len()).filter(|&r| copy.records[r].gone.is_some()).collect();
        assert!(reported.is_subset(&deleted), "round {round}: {reported:?} but only {deleted:?} were deleted");
        assert_eq!(copy.records.len(), all.len(), "round {round}");
        found += usize::from(reported == deleted);
    }
    // At the very beginning nothing tells whether a page has loaded all.
    assert!(found > 330, "{found}");
}
