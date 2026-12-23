# Social Centre

Jedno okno na Messengera, Facebooka, Instagrama, X i TikToka (macOS 14+, Rust, systemowy WebKit).

    ./scripts/bundle.sh                 # buduje dist/Social Centre.app
    open "dist/Social Centre.app"
    cargo test

## Jak to działa

- **Stan**: każda aplikacja ma własny widok, który po pierwszym otwarciu żyje w tle. Przełączenie tylko
  go pokazuje, więc otwarta rozmowa, przewinięcie i niewysłany tekst zostają. Po restarcie wraca ostatni adres
  (`~/Library/Application Support/SocialCentre/state.json`), ale nie niewysłany tekst.
- **Konto główne**: Touch ID lub hasło do Maca. W każdym serwisie logujesz się raz, a sesję przechowuje WebKit.
- **Ograniczenie blokady**: chroni okno aplikacji. Nie szyfruje sesji na dysku; to robi FileVault.

## Skróty

⌘1–⌘5 aplikacje, ⌘L blokada, ⌘R odśwież, ⌘[ / ⌘] wstecz / dalej, ⇧⌘H strona główna serwisu.

## Kod

- `src/services.rs`: lista serwisów i reguły adresów (tu dodasz kolejny serwis)
- `src/main.rs`: okno, menu, przełączanie
- `src/popup.rs`: okna logowania i rozmów
- `src/auth.rs`: Touch ID
- `src/state.rs`: zapis stanu
- `src/ui/shell.html`: pasek boczny i ekran blokady

Ikony: simple-icons (CC0).
