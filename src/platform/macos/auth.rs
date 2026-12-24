//! The "main account": unlocking with Touch ID or the macOS password.
use crate::i18n::{self, Problem};
use block2::RcBlock;
use objc2::runtime::Bool;
use objc2_foundation::{NSError, NSString};
use objc2_local_authentication::{LAContext, LAPolicy};
use tao::window::Window;

/// Fails with the reason, for example when the Mac account has no password.
pub fn native_unlock_available() -> Result<(), String> {
    let policy = LAPolicy::DeviceOwnerAuthentication;
    unsafe { LAContext::new().canEvaluatePolicy_error(policy) }
        .map_err(|error| describe(&error).logged)
}

/// The system describes the error to the user in their language. The log gets its number.
fn describe(error: &NSError) -> Problem {
    Problem { shown: error.localizedDescription().to_string(), logged: format!("{} {}", error.domain(), error.code()) }
}

/// Asks the system to verify the user. `done` may run on any thread.
pub fn verify_user(_window: &Window, done: impl Fn(Result<(), Problem>) + Send + 'static) {
    // Touch ID or Apple Watch, falling back to the account password.
    let policy = LAPolicy::DeviceOwnerAuthentication;
    let context = unsafe { LAContext::new() };
    if let Err(error) = unsafe { context.canEvaluatePolicy_error(policy) } {
        return done(Err(describe(&error)));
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
                .map_or_else(|| Problem::new("problem.not_confirmed"), describe))
        });
    });
    let reason = NSString::from_str(i18n::text("verify.touch_id"));
    unsafe { context.evaluatePolicy_localizedReason_reply(policy, &reason, &reply) };
}
