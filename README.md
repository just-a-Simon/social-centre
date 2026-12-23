# Social Centre

Jedno okno na Messengera, Facebooka, Instagrama, X i TikToka. Rust i przeglądarka wbudowana w system.

| System | ARM64 | x86-64 | Wymagania |
|---|---|---|---|
| macOS 14+ | `social-centre-macos-arm64.zip` | `social-centre-macos-x86_64.zip` | – |
| Windows 10/11 | `social-centre-windows-arm64.zip` | `social-centre-windows-x64.zip` | WebView2 (jest w Windows 11) |
| Linux | `social-centre-linux-arm64.deb` / `.tar.gz` | `social-centre-linux-amd64.deb` / `.tar.gz` | WebKitGTK 4.1 |

Na Windows trzymaj `WebView2Loader.dll` obok `social-centre.exe`.

## Budowanie

    cargo test
    ./scripts/macos.sh arm64        # albo x86_64; drugi procesor wymaga rustup
    ./scripts/linux.sh arm64        # albo amd64; wymaga Dockera
    ./scripts/windows.sh            # oba procesory; wymaga Dockera

Wyniki trafiają do `dist/`. `.github/workflows/build.yml` buduje wszystko na GitHubie.

## Odblokowanie i loginy

| System | Odblokowanie | Zaimportowane loginy |
|---|---|---|
| macOS | Touch ID lub hasło do Maca | Pęk kluczy |
| Windows | Windows Hello | DPAPI (konto Windows) |
| Linux; Windows bez Hello; Mac bez hasła | hasło główne | plik szyfrowany XChaCha20-Poly1305, klucz z Argon2id |

- Hasła głównego nie da się odzyskać. „Nie pamiętam hasła” usuwa loginy i wylogowuje z serwisów.
- Loginy są szyfrowane, nie hashowane: z hasha nie da się odtworzyć hasła do formularza.
- Import: Konta → Importuj loginy z pliku CSV… (Chrome, Edge, Safari, Hasła, Firefox). Zostają tylko loginy
  do obsługiwanych serwisów.
- Blokada chroni okno aplikacji. Sesji na dysku nie szyfruje; do tego służy FileVault, BitLocker lub LUKS.

## Stan

Każda aplikacja ma własny widok, który po otwarciu żyje w tle, więc rozmowa, przewinięcie i niewysłany tekst zostają.
Po restarcie wraca ostatni adres, ale nie niewysłany tekst.

## Skróty

Na macOS ⌘, gdzie indziej Ctrl: `1`–`5` aplikacje, `L` blokada, `R` odśwież, `[` `]` wstecz / dalej,
`Shift+H` strona główna, `Shift+L` uzupełnij login, `Shift+K` następne konto.

## Kod

- `src/services.rs`: lista serwisów i reguły adresów (tu dodasz kolejny serwis)
- `src/main.rs`, `src/menu.rs`: okno, przełączanie, menu
- `src/platform/`: wszystko, co zależy od systemu
- `src/password.rs`, `src/vault.rs`: hasło główne, import i przechowywanie loginów
- `src/state.rs`: zapis stanu
- `src/ui/`: pasek boczny, ekran blokady, uzupełnianie formularzy

Ikony: simple-icons (CC0).
