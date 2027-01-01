//! The menu bar and its keyboard shortcuts. Item ids are the commands in `Msg::parse`.
use crate::{i18n::text, services};
use muda::{
    Menu, MenuItem, PredefinedMenuItem, Submenu,
    accelerator::{Accelerator, CMD_OR_CTRL, Code, Modifiers},
};

pub struct AppMenu {
    pub bar: Menu,
    /// The services, in the order of their icons.
    services: Submenu,
    /// Also opens on its own, where there is no menu bar.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub accounts: Submenu,
    labels: Labels,
}

type SetText = Box<dyn Fn(&str)>;

/// Everything with a text of its own, to change it together with the language.
#[derive(Default)]
struct Labels(Vec<(&'static str, SetText)>);

impl Labels {
    fn item(&mut self, id: &str, key: &'static str, shortcut: Option<Accelerator>) -> MenuItem {
        let item = MenuItem::with_id(id, text(key), true, shortcut);
        let label = item.clone();
        self.0.push((key, Box::new(move |text| label.set_text(text))));
        item
    }

    fn submenu(&mut self, key: &'static str) -> Submenu {
        let menu = Submenu::new(text(key), true);
        let label = menu.clone();
        self.0.push((key, Box::new(move |text| label.set_text(text))));
        menu
    }

    /// One that the system takes care of.
    #[cfg(target_os = "macos")]
    fn native(&mut self, key: &'static str, make: fn(Option<&str>) -> PredefinedMenuItem) -> PredefinedMenuItem {
        let item = make(Some(text(key)));
        let label = item.clone();
        self.0.push((key, Box::new(move |text| label.set_text(text))));
        item
    }
}

impl AppMenu {
    /// Keep the shortcuts in step with `platform/windows.rs`.
    pub fn new(order: &[usize]) -> muda::Result<Self> {
        let cmd = |key| Some(Accelerator::new(CMD_OR_CTRL, key));
        let shift = |key| Some(Accelerator::new(CMD_OR_CTRL | Modifiers::SHIFT, key));
        let separator = PredefinedMenuItem::separator;
        let mut labels = Labels::default();

        let app = Submenu::new("Social Centre", true);
        #[cfg(target_os = "macos")]
        app.append_items(&[
            &labels.native("menu.about", |text| PredefinedMenuItem::about(text, None)),
            &separator(),
        ])?;
        app.append_items(&[&labels.item("lock", "shell.lock", cmd(Code::KeyL)), &separator()])?;
        #[cfg(target_os = "macos")]
        app.append_items(&[
            &labels.native("menu.hide", PredefinedMenuItem::hide),
            &labels.native("menu.hide_others", PredefinedMenuItem::hide_others),
            &labels.native("menu.quit", PredefinedMenuItem::quit),
        ])?;
        #[cfg(not(target_os = "macos"))]
        app.append(&labels.item("quit", "menu.quit", cmd(Code::KeyQ)))?;

        let go = labels.submenu("menu.go");
        go.append_items(&[
            &labels.item("back", "menu.back", cmd(Code::BracketLeft)),
            &labels.item("forward", "menu.forward", cmd(Code::BracketRight)),
            &labels.item("reload", "menu.reload", cmd(Code::KeyR)),
            &labels.item("home", "menu.home", shift(Code::KeyH)),
            &separator(),
            &labels.item("inbox", "shell.inbox", shift(Code::KeyN)),
        ])?;
        let accounts = labels.submenu("menu.accounts");
        accounts.append_items(&[
            &labels.item("fill", "shell.fill", shift(Code::KeyL)),
            // Not Ctrl+Alt+L: on Windows that is how a Polish keyboard types "ł".
            &labels.item("switch-login", "menu.fill_next", shift(Code::KeyK)),
            &separator(),
            &labels.item("import", "menu.import", None),
            &labels.item("forget", "menu.forget", None),
        ])?;
        let services = labels.submenu("shell.apps");

        let bar = Menu::with_items(&[&app])?;
        // Without this menu macOS does not deliver ⌘C / ⌘V to web pages.
        #[cfg(target_os = "macos")]
        {
            let edit = labels.submenu("menu.edit");
            edit.append_items(&[
                &labels.native("menu.undo", PredefinedMenuItem::undo),
                &labels.native("menu.redo", PredefinedMenuItem::redo),
                &separator(),
                &labels.native("menu.cut", PredefinedMenuItem::cut),
                &labels.native("menu.copy", PredefinedMenuItem::copy),
                &labels.native("menu.paste", PredefinedMenuItem::paste),
                // ⌘A belongs to the list of apps, which gives way while text is being edited.
                &labels.item("select-all", "menu.select_all", None),
            ])?;
            bar.append(&edit)?;
        }
        bar.append_items(&[&go, &services, &accounts])?;
        #[cfg(target_os = "macos")]
        {
            let window = labels.submenu("menu.window");
            window.append_items(&[
                &labels.native("menu.minimize", PredefinedMenuItem::minimize),
                &labels.native("menu.fullscreen", PredefinedMenuItem::fullscreen),
            ])?;
            bar.append(&window)?;
        }
        let menu = Self { bar, services, accounts, labels };
        menu.set_services(order)?;
        Ok(menu)
    }

    /// Lists the services in the order of their icons. The first nine get a shortcut.
    pub fn set_services(&self, order: &[usize]) -> muda::Result<()> {
        let apps = &self.services;
        while apps.remove_at(0).is_some() {}
        let list = Accelerator::new(CMD_OR_CTRL, Code::KeyA);
        apps.append(&MenuItem::with_id("list", text("shell.list"), true, Some(list)))?;
        apps.append(&PredefinedMenuItem::separator())?;
        let digits = [
            Code::Digit1, Code::Digit2, Code::Digit3, Code::Digit4, Code::Digit5, Code::Digit6,
            Code::Digit7, Code::Digit8, Code::Digit9,
        ];
        for (slot, &index) in order.iter().enumerate() {
            let key = digits.get(slot).map(|&key| Accelerator::new(CMD_OR_CTRL, key));
            apps.append(&MenuItem::with_id(format!("slot:{slot}"), services::get(index).name, true, key))?;
        }
        Ok(())
    }

    /// Shows everything in the language that is in use now.
    pub fn translate(&self, order: &[usize]) -> muda::Result<()> {
        for (key, set_text) in &self.labels.0 {
            set_text(text(key));
        }
        // With GTK, muda does not change the title of a menu on the bar. Put back, it is drawn anew.
        #[cfg(target_os = "linux")]
        for (position, item) in self.bar.items().iter().enumerate() {
            if let Some(menu) = item.as_submenu() {
                self.bar.remove(menu)?;
                self.bar.insert(menu, position)?;
            }
        }
        self.set_services(order)
    }
}
