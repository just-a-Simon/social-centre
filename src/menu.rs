//! The menu bar and its keyboard shortcuts. Item ids are the commands in `Msg::parse`.
use crate::services::SERVICES;
use muda::{
    Menu, MenuItem, PredefinedMenuItem, Submenu,
    accelerator::{Accelerator, CMD_OR_CTRL, Code, Modifiers},
};

fn item(id: &str, text: &str, modifiers: Modifiers, key: Code) -> MenuItem {
    MenuItem::with_id(id, text, true, Some(Accelerator::new(modifiers, key)))
}

/// Keep the shortcuts in step with `platform/windows.rs`.
pub fn build() -> muda::Result<Menu> {
    let cmd = CMD_OR_CTRL;
    let shift = CMD_OR_CTRL | Modifiers::SHIFT;
    let separator = PredefinedMenuItem::separator;

    let app = Submenu::new("Social Centre", true);
    #[cfg(target_os = "macos")]
    app.append_items(&[&PredefinedMenuItem::about(None, None), &separator()])?;
    app.append_items(&[&item("lock", "Zablokuj", cmd, Code::KeyL), &separator()])?;
    #[cfg(target_os = "macos")]
    app.append_items(&[
        &PredefinedMenuItem::hide(None),
        &PredefinedMenuItem::hide_others(None),
        &PredefinedMenuItem::quit(None),
    ])?;
    #[cfg(not(target_os = "macos"))]
    app.append(&item("quit", "Zakończ", cmd, Code::KeyQ))?;

    let go = Submenu::with_items(
        "Nawigacja",
        true,
        &[
            &item("back", "Wstecz", cmd, Code::BracketLeft),
            &item("forward", "Dalej", cmd, Code::BracketRight),
            &item("reload", "Odśwież", cmd, Code::KeyR),
            &item("home", "Strona główna", shift, Code::KeyH),
        ],
    )?;
    let accounts = Submenu::with_items(
        "Konta",
        true,
        &[
            &item("fill", "Uzupełnij login", shift, Code::KeyL),
            // Not Ctrl+Alt+L: on Windows that is how a Polish keyboard types "ł".
            &item("switch-login", "Uzupełnij następnym kontem", shift, Code::KeyK),
            &separator(),
            &MenuItem::with_id("import", "Importuj loginy z pliku CSV…", true, None),
            &MenuItem::with_id("forget", "Usuń zaimportowane loginy…", true, None),
        ],
    )?;
    let apps = Submenu::new("Aplikacje", true);
    let digits = [
        Code::Digit1, Code::Digit2, Code::Digit3, Code::Digit4, Code::Digit5, Code::Digit6,
        Code::Digit7, Code::Digit8, Code::Digit9,
    ];
    for (index, (service, key)) in SERVICES.iter().zip(digits).enumerate() {
        apps.append(&item(&format!("select:{index}"), service.name, cmd, key))?;
    }

    let menu = Menu::with_items(&[&app])?;
    // Without this menu macOS does not deliver ⌘C / ⌘V to web pages.
    #[cfg(target_os = "macos")]
    menu.append(&Submenu::with_items(
        "Edycja",
        true,
        &[
            &PredefinedMenuItem::undo(None),
            &PredefinedMenuItem::redo(None),
            &separator(),
            &PredefinedMenuItem::cut(None),
            &PredefinedMenuItem::copy(None),
            &PredefinedMenuItem::paste(None),
            &PredefinedMenuItem::select_all(None),
        ],
    )?)?;
    menu.append_items(&[&go, &apps, &accounts])?;
    #[cfg(target_os = "macos")]
    menu.append(&Submenu::with_items(
        "Okno",
        true,
        &[&PredefinedMenuItem::minimize(None), &PredefinedMenuItem::fullscreen(None)],
    )?)?;
    Ok(menu)
}
