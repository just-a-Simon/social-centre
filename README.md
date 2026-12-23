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

## Import loginów

Konta → Importuj loginy z pliku CSV… (eksport z Chrome, Edge, Safari, Haseł lub Firefoksa). Aplikacja zachowuje
tylko loginy do obsługiwanych serwisów, zaszyfrowane w Pęku kluczy macOS. To szyfrowanie, nie hash: z hasha nie da
się odtworzyć hasła do formularza. Ikona klucza lub ⇧⌘L uzupełnia pola, a „Zaloguj” klikasz sam(a).
Po przebudowaniu aplikacji macOS może raz zapytać o dostęp do Pęku kluczy.

## Skróty

⌘1–⌘5 aplikacje, ⌘L blokada, ⇧⌘L uzupełnij login, ⌥⌘L następne konto, ⌘R odśwież, ⌘[ / ⌘] wstecz / dalej, ⇧⌘H strona główna serwisu.

## Kod

- `src/services.rs`: lista serwisów i reguły adresów (tu dodasz kolejny serwis)
- `src/main.rs`: okno, menu, przełączanie
- `src/popup.rs`: okna logowania i rozmów
- `src/auth.rs`: Touch ID
- `src/vault.rs`, `src/ui/fill.js`: import, Pęk kluczy, uzupełnianie
- `src/dialog.rs`: okna dialogowe
- `src/state.rs`: zapis stanu
- `src/ui/shell.html`: pasek boczny i ekran blokady

Ikony: simple-icons (CC0).
