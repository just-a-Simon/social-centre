//! The "main account": unlocking with Touch ID or the macOS password.
use block2::RcBlock;
use objc2::runtime::Bool;
use objc2_foundation::{NSError, NSString};
use objc2_local_authentication::{LAContext, LAPolicy};
use tao::window::Window;

/// Fails with the reason, for example when the Mac account has no password.
pub fn native_unlock_available() -> Result<(), String> {
    let policy = LAPolicy::DeviceOwnerAuthentication;
    unsafe { LAContext::new().canEvaluatePolicy_error(policy) }
        .map_err(|error| error.localizedDescription().to_string())
}

/// Asks the system to verify the user. `done` may run on any thread.
pub fn verify_user(_window: &Window, done: impl Fn(Result<(), String>) + Send + 'static) {
    // Touch ID or Apple Watch, falling back to the account password.
    let policy = LAPolicy::DeviceOwnerAuthentication;
    let context = unsafe { LAContext::new() };
    if let Err(error) = unsafe { context.canEvaluatePolicy_error(policy) } {
        return done(Err(error.localizedDescription().to_string()));
    }
    // The block holds the context so that it outlives this function.
    let keep = context.clone();
    let reply = RcBlock::new(move |ok: Bool, error: *mut NSError| {
        let _ = &keep;
        done(if ok.as_bool() {
            Ok(())
        } else {
            // SAFETY: the system passes either null or a valid error.
            Err(unsafe { error.as_ref() }
                .map(|e| e.localizedDescription().to_string())
                .unwrap_or_else(|| "Nie udało się potwierdzić tożsamości".into()))
        });
    });
    let reason = NSString::from_str("odblokować Twoje konta społecznościowe");
    unsafe { context.evaluatePolicy_localizedReason_reply(policy, &reason, &reply) };
}
