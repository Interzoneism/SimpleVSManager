use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::ser::SerializeStruct as _;
use svsm_core::sync::LockExt as _;

/// Error returned to the frontend. Kept as a plain message for now; add a `kind` field when the
/// UI needs to branch on error types.
#[derive(Debug, thiserror::Error, specta::Type)]
#[error("{message}")]
pub struct AppError {
    pub message: String,
}

/// The last error written, so one repeated by polling isn't written every time.
static LAST_LOGGED: Mutex<Option<(String, Instant)>> = Mutex::new(None);
const REPEAT_QUIET: Duration = Duration::from_secs(60);

/// Serialised only when a command returns the error to the window, so this is where every
/// error the user sees is written to the log.
impl serde::Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        {
            let mut last = LAST_LOGGED.lock_safe();
            let repeat = last.as_ref().is_some_and(|(m, at)| *m == self.message && at.elapsed() < REPEAT_QUIET);
            if !repeat {
                tracing::warn!("Error shown in the window: {}", self.message);
                *last = Some((self.message.clone(), Instant::now()));
            }
        }
        let mut s = serializer.serialize_struct("AppError", 1)?;
        s.serialize_field("message", &self.message)?;
        s.end()
    }
}

impl AppError {
    pub fn msg(message: impl Into<String>) -> Self {
        Self { message: message.into() }
    }
}

impl From<svsm_core::CoreError> for AppError {
    fn from(e: svsm_core::CoreError) -> Self {
        Self::msg(e.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
