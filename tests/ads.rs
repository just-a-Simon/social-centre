//! Whether the web engine of this system really refuses requests to advertising networks. Uses the same code as the
//! app, on small pages from a server in this process, so nothing reaches the network.
#[allow(dead_code, unused_imports)]
#[path = "../src/ads.rs"]
mod ads;
#[cfg(target_os = "linux")]
#[path = "../src/platform/linux/ads.rs"]
mod engine;
#[cfg(target_os = "macos")]
#[path = "../src/platform/macos/ads.rs"]
mod engine;
#[cfg(windows)]
#[path = "../src/platform/windows/ads.rs"]
mod engine;

/// Stands in for what the user has chosen.
#[allow(dead_code)]
mod options {
    #[derive(Clone, Copy)]
    pub enum Choice {
        Partners,
        Sponsors,
    }
    pub fn is_on(_choice: Choice) -> bool {
        true
    }
}

/// Stands in for the log of the app.
#[allow(dead_code)]
mod log {
    pub fn warn(event: &str, fields: serde_json::Value) {
        println!("{event} {fields}");
    }
}

use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    process::exit,
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
use tao::{
    event::Event,
    event_loop::{ControlFlow, EventLoopBuilder},
    window::{Window, WindowBuilder},
};
use wry::{PageLoadEvent, WebView, WebViewBuilder};

/// Plays the advertising network. The site itself is at 127.0.0.1, which counts as another one.
const AD_HOST: &str = "localhost";
/// The rules may not be ready when the first page loads.
const ATTEMPTS: usize = 20;

type Requests = Arc<Mutex<Vec<String>>>;

/// Notes the host and path of each request, and answers those that end with "page" with a page.
fn answer(stream: TcpStream, port: u16, requests: &Requests) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let (mut first, mut host) = (String::new(), String::new());
    reader.read_line(&mut first)?;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some(value) = line.to_ascii_lowercase().strip_prefix("host:") {
            host = value.trim().split(':').next().unwrap_or_default().to_owned();
        }
    }
    let path = first.split(' ').nth(1).unwrap_or_default().to_owned();
    let body = path.strip_suffix("/page").map(|name| {
        let ad = format!("http://{AD_HOST}:{port}{name}");
        format!(
            "<!doctype html><img src='{ad}/ad.png'><script src='{ad}/ad.js'></script><iframe src='{ad}/frame'></iframe>
             <img src='http://127.0.0.1:{port}{name}/picture?from={AD_HOST}:{port}/'>"
        )
    });
    requests.lock().unwrap().push(format!("{host}{path}"));
    let body = body.unwrap_or_default();
    let mut stream = stream;
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
}

fn build(window: &Window, builder: WebViewBuilder) -> WebView {
    #[cfg(target_os = "linux")]
    let view = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        builder.build_gtk(window.default_vbox().unwrap())
    };
    #[cfg(not(target_os = "linux"))]
    let view = builder.build_as_child(window);
    view.unwrap()
}

fn prepare() {
    #[cfg(target_os = "macos")]
    engine::prepare(&ads::rules(ads::hosts().chain([AD_HOST])));
    #[cfg(target_os = "linux")]
    engine::prepare(&ads::rules(ads::hosts().chain([AD_HOST])), &std::env::temp_dir().join("social-centre-ads-test"));
}

/// `port` is a part of the address on Windows, where a pattern covers only the usual one.
#[cfg_attr(not(windows), allow(unused_variables))]
fn attach(view: &WebView, port: u16) {
    #[cfg(target_os = "macos")]
    engine::attach(wry::WebViewExtMacOS::manager(view));
    #[cfg(target_os = "linux")]
    engine::attach(webkit2gtk::WebViewExt::user_content_manager(&wry::WebViewExtUnix::webview(view)).unwrap());
    #[cfg(windows)]
    {
        let host = format!("{AD_HOST}:{port}");
        let patterns: Vec<_> = ads::patterns([host.as_str()].into_iter()).collect();
        engine::attach(view, patterns.into_iter(), |url| ads::is_ad([AD_HOST].into_iter(), url, |_| false)).unwrap();
    }
}

fn main() {
    if cfg!(target_os = "linux") && ["DISPLAY", "WAYLAND_DISPLAY"].iter().all(|name| std::env::var_os(name).is_none()) {
        println!("skipped: this test needs a display, for example from xvfb-run");
        return;
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let requests = Requests::default();
    let seen = requests.clone();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let requests = requests.clone();
            thread::spawn(move || answer(stream, port, &requests));
        }
    });
    thread::spawn(|| {
        thread::sleep(Duration::from_secs(90));
        println!("the pages took too long");
        exit(1);
    });

    let event_loop = EventLoopBuilder::<()>::with_user_event().build();
    let window = WindowBuilder::new().with_visible(false).build(&event_loop).unwrap();
    let new_view = || {
        let proxy = event_loop.create_proxy();
        build(&window, WebViewBuilder::new().with_on_page_load_handler(move |event, _| {
            if matches!(event, PageLoadEvent::Finished) {
                let _ = proxy.send_event(());
            }
        }))
    };
    let (plain, filtered) = (new_view(), new_view());
    prepare();
    attach(&filtered, port);

    let load = move |view: &WebView, host: &str, name: &str| view.load_url(&format!("http://{host}:{port}/{name}/page")).unwrap();
    // Whether each of these was asked for. Pictures may be asked for twice.
    let loaded = move |name: &str| {
        let seen = seen.lock().unwrap();
        ["ad.png", "ad.js", "frame", "picture"]
            .map(|file| seen.iter().any(|url| url.contains(&format!("/{name}/{file}"))))
    };
    load(&plain, "127.0.0.1", "plain");
    let mut attempt = 0;
    let mut own = false;
    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        let Event::UserEvent(()) = event else { return };
        if own {
            assert_eq!(loaded("own"), [true; 4], "a site may load from its own domain");
            println!("adverts were refused and the rest was loaded");
            exit(0);
        }
        if attempt == 0 {
            assert_eq!(loaded("plain"), [true; 4], "without the filter everything loads");
        } else if loaded(&format!("filtered{attempt}")) == [false, false, false, true] {
            own = true;
            // On Windows the app itself tells which hosts belong to the site.
            if cfg!(windows) {
                println!("adverts were refused and the rest was loaded");
                exit(0);
            }
            return load(&filtered, AD_HOST, "own");
        } else {
            assert!(attempt < ATTEMPTS, "adverts were loaded: {:?}", loaded(&format!("filtered{attempt}")));
            thread::sleep(Duration::from_millis(250));
        }
        attempt += 1;
        load(&filtered, "127.0.0.1", &format!("filtered{attempt}"));
    })
}
