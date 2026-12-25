//! Signing in to Google or Apple with a passkey from a phone (QR code + Bluetooth).
//!
//! WebKit refuses passkeys in apps without the `web-browser.public-key-credential`
//! entitlement, which Apple grants on request to registered developers only. The phone
//! protocol itself (CTAP hybrid) needs just the ordinary Bluetooth permission, so the app
//! speaks it directly: `passkey.js` passes the request here and gets the signed answer.
use crate::{i18n::{Problem, text}, log};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use block2::{DynBlock, RcBlock};
use btleplug::{
    api::{Central, CentralState, Manager as _},
    platform::Manager,
};
use dispatch2::DispatchQueue;
use flate2::read::DeflateDecoder;
use objc2::{
    AnyThread, MainThreadMarker, MainThreadOnly, class, define_class, msg_send, rc::Retained,
    runtime::{AnyObject, ProtocolObject},
};
use objc2_app_kit::{
    NSAlert, NSAlertFirstButtonReturn, NSImage, NSImageView, NSModalResponse, NSWindow,
};
use objc2_foundation::{
    NSData, NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, ns_string,
};
use objc2_web_kit::{
    WKContentWorld, WKScriptMessage, WKScriptMessageHandlerWithReply, WKUserContentController,
    WKUserScript, WKUserScriptInjectionTime, WKWebView,
};
use qrcode::{QrCode, render::svg};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{cell::RefCell, io::Read, thread, time::Duration};
use tokio::sync::oneshot;
use webauthn_authenticator_rs::{
    cable::connect_cable_authenticator,
    ctap2::commands::{GetAssertionRequest, GetAssertionResponse},
    error::WebauthnCError,
    types::{CableRequestType, CableState, EnrollSampleStatus},
    ui::UiCallback,
};
use webauthn_rs_proto::PublicKeyCredentialRequestOptions;

/// The only pages that may use this, and the domain whose passkeys each may ask for.
const SITES: &[Site] = &[
    Site { host: "accounts.google.com", domain: "google.com" },
    Site { host: "appleid.apple.com", domain: "apple.com" },
];

struct Site {
    host: &'static str,
    domain: &'static str,
}

/// Time to answer the Bluetooth permission prompt, and then to scan the code.
const BLUETOOTH_TIMEOUT: Duration = Duration::from_secs(60);
const SCAN_TIMEOUT: Duration = Duration::from_secs(180);
/// Far more than any site keeps with a passkey.
const MAX_BLOB: u32 = 1 << 20;
const QR_SIZE: f64 = 240.0;

/// Only pages get to see this.
const CANCELLED: &str = "Cancelled";

/// What `passkey.js` sends.
#[derive(Deserialize)]
struct Request {
    #[serde(flatten)]
    options: PublicKeyCredentialRequestOptions,
    /// The site wants the data it stored with the passkey. Apple refuses sign-ins without it.
    #[serde(rename = "largeBlobRead", default)]
    large_blob_read: bool,
}

type Reply = RcBlock<dyn Fn(*mut AnyObject, *mut NSString)>;

/// The sign-in in progress. There is at most one.
struct Session {
    id: u64,
    site: &'static Site,
    window: Retained<NSWindow>,
    reply: Reply,
    alert: Option<Retained<NSAlert>>,
    /// Dropping it stops waiting for the phone.
    _cancel: oneshot::Sender<()>,
}

thread_local! {
    // Main thread only.
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
    static LAST_ID: RefCell<u64> = const { RefCell::new(0) };
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    struct Handler;

    unsafe impl NSObjectProtocol for Handler {}

    unsafe impl WKScriptMessageHandlerWithReply for Handler {
        #[unsafe(method(userContentController:didReceiveScriptMessage:replyHandler:))]
        fn received(
            &self,
            _controller: &WKUserContentController,
            message: &WKScriptMessage,
            reply: &DynBlock<dyn Fn(*mut AnyObject, *mut NSString)>,
        ) {
            if let Err(error) = receive(message, reply) {
                reply.call((std::ptr::null_mut(), Retained::as_ptr(&NSString::from_str(&error)).cast_mut()));
            }
        }
    }
);

/// Popups share the controller of the page that opened them, so this covers them too.
pub fn install(webview: &WKWebView) {
    let mtm = MainThreadMarker::new().expect("web views are created on the main thread");
    let handler: Retained<Handler> = unsafe { msg_send![Handler::alloc(mtm), init] };
    unsafe {
        let controller = webview.configuration().userContentController();
        let world = WKContentWorld::pageWorld(mtm);
        controller.addScriptMessageHandlerWithReply_contentWorld_name(
            ProtocolObject::from_ref(&*handler),
            &world,
            ns_string!("passkey"),
        );
        controller.addUserScript(&WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
            WKUserScript::alloc(mtm),
            &NSString::from_str(include_str!("../../ui/passkey.js")),
            WKUserScriptInjectionTime::AtDocumentStart,
            true,
        ));
    }
}

fn cancelled() -> Problem {
    CANCELLED.to_owned().into()
}

/// Abandons the sign-in in progress, if any.
pub fn cancel() {
    finish(None, Err(cancelled()));
}

/// Abandons it only if it belongs to `window`.
pub fn cancel_for(window: &NSWindow) {
    let ours = SESSION.with_borrow(|s| s.as_ref().is_some_and(|s| std::ptr::eq(&*s.window, window)));
    if ours {
        cancel();
    }
}

fn receive(
    message: &WKScriptMessage,
    reply: &DynBlock<dyn Fn(*mut AnyObject, *mut NSString)>,
) -> Result<(), String> {
    // Any page can post here, so ask WebKit, not the page, who is calling.
    let (site, webview, body) = unsafe {
        let frame = message.frameInfo();
        let origin = frame.securityOrigin();
        let secure = frame.isMainFrame()
            && origin.protocol().to_string() == "https"
            && matches!(origin.port(), 0 | 443);
        let host = origin.host().to_string();
        let site = SITES.iter().find(|site| secure && site.host == host);
        (site, message.webView(), message.body())
    };
    let site = site.ok_or("Not allowed")?;
    let body = body.downcast::<NSString>().map_err(|_| "Bad request")?.to_string();
    let window = webview.and_then(|view| view.window()).ok_or("No window")?;
    if body == "cancel" {
        cancel_for(&window);
        return Err(CANCELLED.into());
    }
    let request = parse_request(site, &body).inspect_err(|_| {
        // Not the reason, which may quote the request.
        log::warn("passkey.failed", json!({ "host": site.host, "error": "Bad request" }));
    })?;

    cancel();
    let id = LAST_ID.with_borrow_mut(|id| {
        *id += 1;
        *id
    });
    let (cancel, abandoned) = oneshot::channel();
    SESSION.set(Some(Session { id, site, window, reply: reply.copy(), alert: None, _cancel: cancel }));
    thread::spawn(move || {
        let result = authenticate(id, site, request, abandoned);
        on_main(move || finish(Some(id), result));
    });
    Ok(())
}

fn parse_request(site: &Site, body: &str) -> Result<Request, String> {
    let request: Request =
        serde_json::from_str(body).map_err(|e| format!("Bad request: {e}"))?;
    if ![site.domain, site.host].contains(&request.options.rp_id.as_str()) {
        return Err("Not allowed".into());
    }
    Ok(request)
}

/// What the phone signs (by hash) and the site checks.
fn client_data(site: &Site, options: &PublicKeyCredentialRequestOptions) -> Result<Vec<u8>, String> {
    // Serialising the options encodes the challenge the way WebAuthn wants it.
    let encoded = serde_json::to_value(options).map_err(|e| e.to_string())?;
    let challenge = encoded["challenge"].as_str().ok_or("Bad challenge")?;
    Ok(format!(
        r#"{{"type":"webauthn.get","challenge":{},"origin":"https://{}","crossOrigin":false}}"#,
        json!(challenge),
        site.host
    )
    .into_bytes())
}

/// Runs on its own thread. Returns the credential as JSON.
fn authenticate(
    id: u64,
    site: &Site,
    request: Request,
    abandoned: oneshot::Receiver<()>,
) -> Result<String, Problem> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    let ui = PhoneUi { id };
    let result = (|| {
        let client_data = client_data(site, &request.options)?;
        let assertion = GetAssertionRequest {
            rp_id: request.options.rp_id,
            client_data_hash: Sha256::digest(&client_data).to_vec(),
            allow_list: request.options.allow_credentials,
            large_blob_read: request.large_blob_read,
            options: None,
            pin_uv_auth_param: None,
            pin_uv_auth_proto: None,
        };
        let only_credential = match &assertion.allow_list[..] {
            [credential] => Some(credential.id.clone()),
            _ => None,
        };
        let answer = runtime.block_on(async {
            tokio::select! {
                _ = abandoned => Err(cancelled()),
                result = async {
                    wait_for_bluetooth().await?;
                    let phone = connect_cable_authenticator(CableRequestType::GetAssertion, &ui);
                    let mut phone = tokio::time::timeout(SCAN_TIMEOUT, phone)
                        .await
                        .map_err(|_| Problem::new("passkey.no_phone"))?
                        .map_err(describe)?;
                    phone.get_assertion(assertion, request.options.user_verification).await.map_err(describe)
                } => result,
            }
        })?;
        credential_json(answer, only_credential, &client_data)
    })();
    runtime.shutdown_background();
    result
}

/// `only_credential` is for phones that leave out the id when there was just one choice.
fn credential_json(
    answer: GetAssertionResponse,
    only_credential: Option<Vec<u8>>,
    client_data: &[u8],
) -> Result<String, Problem> {
    let incomplete = || Problem::new("passkey.incomplete");
    let encode = |bytes: &[u8]| URL_SAFE_NO_PAD.encode(bytes);
    let id = answer.credential.map(|c| c.id).or(only_credential).ok_or_else(incomplete)?;
    let mut extensions = json!({});
    if let Some((compressed, size)) = answer.large_blob {
        let blob = inflate(&compressed, size).ok_or_else(|| Problem::new("passkey.damaged"))?;
        extensions = json!({ "largeBlob": { "blob": encode(&blob) } });
    }
    Ok(json!({
        "id": encode(&id),
        "rawId": encode(&id),
        "type": "public-key",
        "authenticatorAttachment": "cross-platform",
        "clientExtensionResults": extensions,
        "response": {
            "clientDataJSON": encode(client_data),
            "authenticatorData": encode(&answer.auth_data.ok_or_else(incomplete)?),
            "signature": encode(&answer.signature.ok_or_else(incomplete)?),
            "userHandle": answer.user_handle.map(|handle| encode(&handle)),
        },
    })
    .to_string())
}

fn inflate(compressed: &[u8], size: u32) -> Option<Vec<u8>> {
    let mut blob = Vec::new();
    // One byte more than promised, to notice when there is too much.
    let limit = u64::from(size) + 1;
    DeflateDecoder::new(compressed).take(limit).read_to_end(&mut blob).ok()?;
    (size <= MAX_BLOB && blob.len() == size as usize).then_some(blob)
}

/// Asking for the state is what makes macOS show its permission prompt. A scan started
/// before Bluetooth is ready is silently ignored, so wait until it is.
async fn wait_for_bluetooth() -> Result<(), Problem> {
    let wait = async {
        let failed = |e: btleplug::Error| Problem::from(format!("Bluetooth: {e}"));
        let adapters = Manager::new().await.map_err(failed)?.adapters().await.map_err(failed)?;
        let adapter = adapters.first().ok_or_else(|| Problem::new("passkey.no_bluetooth"))?;
        loop {
            match adapter.adapter_state().await.map_err(failed)? {
                CentralState::PoweredOn => return Ok(()),
                CentralState::PoweredOff => return Err(Problem::new("passkey.bluetooth_off")),
                CentralState::Unknown if bluetooth_denied() => return Err(Problem::new("passkey.bluetooth_denied")),
                CentralState::Unknown => tokio::time::sleep(Duration::from_millis(200)).await,
            }
        }
    };
    tokio::time::timeout(BLUETOOTH_TIMEOUT, wait)
        .await
        .unwrap_or_else(|_| Err(Problem::new("passkey.bluetooth_denied")))
}

fn bluetooth_denied() -> bool {
    // CBManagerAuthorization: 0 not asked yet, 1 restricted, 2 denied, 3 allowed.
    let authorization: isize = unsafe { msg_send![class!(CBManager), authorization] };
    matches!(authorization, 1 | 2)
}

fn describe(error: WebauthnCError) -> Problem {
    match error {
        WebauthnCError::PermissionDenied => Problem::new("passkey.bluetooth_denied"),
        WebauthnCError::Ctap(error) => Problem::with("passkey.refused", &[("error", &format!("{error:?}"))]),
        error => {
            let error = error.to_string();
            // What follows the kind of the error may name a device or an address.
            let kind = error.split(':').next().unwrap_or_default().to_owned();
            Problem { logged: kind, ..Problem::with("passkey.disconnected", &[("error", &error)]) }
        }
    }
}

fn on_main(action: impl FnOnce() + Send + 'static) {
    DispatchQueue::main().exec_async(action);
}

/// Ends the session `id`, or whichever is running, and answers the page.
fn finish(id: Option<u64>, result: Result<String, Problem>) {
    let session = SESSION.with_borrow_mut(|s| s.take_if(|s| id.is_none_or(|id| s.id == id)));
    let Some(session) = session else { return };
    if let Some(alert) = &session.alert {
        session.window.endSheet(&alert.window());
    }
    match result {
        Ok(credential) => {
            let credential = NSString::from_str(&credential);
            session.reply.call((Retained::as_ptr(&credential).cast_mut().cast(), std::ptr::null_mut()));
        }
        Err(error) => {
            let reason = NSString::from_str(&error.shown);
            session.reply.call((std::ptr::null_mut(), Retained::as_ptr(&reason).cast_mut()));
            if error != cancelled() {
                log::warn("passkey.failed", json!({ "host": session.site.host, "error": error.logged }));
                let alert = new_alert(text("passkey.failed"), &error.shown, text("dialog.ok"));
                alert.beginSheetModalForWindow_completionHandler(&session.window, None);
            }
        }
    }
}

fn new_alert(title: &str, details: &str, button: &str) -> Retained<NSAlert> {
    let alert = NSAlert::new(MainThreadMarker::new().expect("dialogs are shown on the main thread"));
    alert.setMessageText(&NSString::from_str(title));
    alert.setInformativeText(&NSString::from_str(details));
    alert.addButtonWithTitle(&NSString::from_str(button));
    alert
}

fn show_code(id: u64, image: &str) {
    SESSION.with_borrow_mut(|session| {
        let Some(session) = session.as_mut().filter(|s| s.id == id) else { return };
        let alert = new_alert(text("passkey.scan"), text("passkey.scan_text"), text("dialog.cancel"));
        let size = NSSize::new(QR_SIZE, QR_SIZE);
        if let Some(image) = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(image.as_bytes())) {
            image.setSize(size);
            let view = NSImageView::initWithFrame(
                NSImageView::alloc(alert.mtm()),
                NSRect::new(NSPoint::new(0.0, 0.0), size),
            );
            view.setImage(Some(&image));
            alert.setAccessoryView(Some(&view));
        }
        let closed = RcBlock::new(move |response: NSModalResponse| {
            if response == NSAlertFirstButtonReturn {
                // The click has already closed the sheet.
                SESSION.with_borrow_mut(|s| s.as_mut().filter(|s| s.id == id).map(|s| s.alert.take()));
                finish(Some(id), Err(cancelled()));
            }
        });
        alert.beginSheetModalForWindow_completionHandler(&session.window, Some(&closed));
        session.alert = Some(alert);
    });
}

fn show_status(id: u64, details: &str) {
    SESSION.with_borrow(|session| {
        let Some(alert) = session.as_ref().filter(|s| s.id == id).and_then(|s| s.alert.as_ref()) else {
            return;
        };
        alert.setMessageText(&NSString::from_str(text("passkey.connected")));
        alert.setInformativeText(&NSString::from_str(details));
        alert.setAccessoryView(None);
        alert.layout();
    });
}

fn qr_svg(url: &str) -> Option<String> {
    let code = QrCode::new(url).ok()?;
    let side = QR_SIZE as u32;
    Some(code.render::<svg::Color>().min_dimensions(side, side).build())
}

/// Progress reports from the library, which arrive on background threads.
#[derive(Debug)]
struct PhoneUi {
    id: u64,
}

impl UiCallback for PhoneUi {
    /// Phones verify the user themselves.
    fn request_pin(&self) -> Option<String> {
        None
    }
    fn request_touch(&self) {}
    fn processing(&self) {}
    fn fingerprint_enrollment_feedback(&self, _: u32, _: Option<EnrollSampleStatus>) {}

    fn cable_qr_code(&self, _: CableRequestType, url: String) {
        let id = self.id;
        match qr_svg(&url) {
            Some(image) => on_main(move || show_code(id, &image)),
            None => on_main(move || finish(Some(id), Err(Problem::new("passkey.no_code")))),
        }
    }

    fn dismiss_qr_code(&self) {
        let id = self.id;
        on_main(move || show_status(id, text("passkey.connecting")));
    }

    fn cable_status_update(&self, state: CableState) {
        if state == CableState::WaitingForAuthenticatorResponse {
            let id = self.id;
            on_main(move || show_status(id, text("passkey.confirm")));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(rp_id: &str) -> String {
        json!({
            "challenge": "-_8AAQ", "rpId": rp_id, "userVerification": "preferred",
            "allowCredentials": [{ "type": "public-key", "id": "AQID" }],
        })
        .to_string()
    }

    #[test]
    fn sites_get_only_their_own_passkeys() {
        let [google, apple] = SITES else { panic!() };
        assert!(parse_request(google, &request("google.com")).is_ok());
        assert!(parse_request(google, &request("accounts.google.com")).is_ok());
        assert!(parse_request(google, &request("apple.com")).is_err());
        assert!(parse_request(google, &request("evil-google.com")).is_err());
        assert!(parse_request(apple, &request("apple.com")).is_ok());
        assert!(parse_request(apple, &request("google.com")).is_err());
        assert!(parse_request(apple, "{}").is_err());
    }

    #[test]
    fn the_log_does_not_name_devices() {
        let problem = describe(WebauthnCError::BluetoothError("Anna's phone".into()));
        assert_eq!(problem.logged, "Bluetooth error");
        assert!(problem.shown.contains("Anna's phone"));
        assert_eq!(describe(WebauthnCError::Cancelled).logged, "Cancelled");
    }

    /// Apple does not say which account it expects.
    #[test]
    fn accepts_a_request_without_credentials() {
        let body = r#"{"challenge":"AQID","rpId":"apple.com","userVerification":"preferred","allowCredentials":[]}"#;
        assert!(parse_request(&SITES[1], body).unwrap().options.allow_credentials.is_empty());
    }

    #[test]
    fn client_data_follows_webauthn() {
        let Request { options, large_blob_read } = parse_request(&SITES[0], &request("google.com")).unwrap();
        assert!(!large_blob_read);
        assert_eq!(options.allow_credentials[0].id, [1, 2, 3]);
        assert_eq!(
            String::from_utf8(client_data(&SITES[0], &options).unwrap()).unwrap(),
            r#"{"type":"webauthn.get","challenge":"-_8AAQ","origin":"https://accounts.google.com","crossOrigin":false}"#
        );
    }

    /// `passkey.js` relies on these names and on unpadded base64url.
    #[test]
    fn credential_json_matches_the_script() {
        use std::io::Write;
        let mut deflate = flate2::write::DeflateEncoder::new(Vec::new(), Default::default());
        deflate.write_all(b"blob").unwrap();
        let compressed = deflate.finish().unwrap();
        let answer = |size| GetAssertionResponse {
            credential: None,
            auth_data: Some(vec![1]),
            signature: Some(vec![3]),
            user_handle: Some(vec![4]),
            number_of_credentials: None,
            user_selected: None,
            large_blob_key: None,
            large_blob: Some((compressed.clone(), size)),
        };
        let json = credential_json(answer(4), Some(vec![0xfb, 0xff, 0, 1]), &[2]).unwrap();
        let json: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(json["id"], "-_8AAQ");
        assert_eq!(json["response"]["authenticatorData"], "AQ");
        assert_eq!(json["response"]["clientDataJSON"], "Ag");
        assert_eq!(json["response"]["signature"], "Aw");
        assert_eq!(json["response"]["userHandle"], "BA");
        assert_eq!(json["clientExtensionResults"]["largeBlob"]["blob"], "YmxvYg");
        // The promised size must match, and an answer without an id is useless.
        assert!(credential_json(answer(3), Some(vec![1]), &[2]).is_err());
        assert!(credential_json(answer(5), Some(vec![1]), &[2]).is_err());
        assert!(credential_json(answer(4), None, &[2]).is_err());
    }

    #[test]
    fn draws_a_qr_code() {
        assert!(qr_svg("FIDO:/0123456789").unwrap().contains("<svg"));
    }
}
