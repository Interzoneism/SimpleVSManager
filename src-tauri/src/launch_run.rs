//! One game launch: its steps reported as `LaunchProgress` for the launch dialog, and stopping
//! cleanly when the user cancels (anything half made is removed; the game isn't started).

use std::sync::atomic::Ordering;

use tauri::AppHandle;
use tauri_specta::Event;

use crate::error::{AppError, AppResult};
use crate::events::{LaunchProgress, LaunchStage, LaunchStep};
use crate::state::AppState;

/// Returned (as an error) by a step that noticed the cancel; `start_game` turns it into "not started".
pub const CANCELLED: &str = "The launch was cancelled.";

pub struct LaunchRun<'a, R: tauri::Runtime> {
    app: &'a AppHandle<R>,
    state: &'a AppState,
    pub world: Option<String>,
    /// The server being joined, if any.
    pub server: Option<String>,
    step: u32,
    pub total: u32,
    kind: LaunchStep,
    label: String,
}

impl<'a, R: tauri::Runtime> LaunchRun<'a, R> {
    pub fn new(app: &'a AppHandle<R>, state: &'a AppState, world: Option<String>, total: u32) -> Self {
        Self { app, state, world, server: None, step: 0, total, kind: LaunchStep::CheckingMods, label: String::new() }
    }

    pub fn cancelled(&self) -> bool {
        self.state.cancel_launch.load(Ordering::Relaxed)
    }

    /// Errors with [`CANCELLED`] once the user cancelled.
    pub fn check(&self) -> AppResult<()> {
        if self.cancelled() {
            Err(AppError::msg(CANCELLED))
        } else {
            Ok(())
        }
    }

    fn emit(&self, stage: LaunchStage) {
        let event = LaunchProgress {
            stage,
            step_kind: self.kind,
            step: self.step.max(1),
            total: self.total.max(self.step).max(1),
            label: self.label.clone(),
            world: self.world.clone(),
            server: self.server.clone(),
            percent: None,
            can_cancel: stage == LaunchStage::Running && self.kind != LaunchStep::Starting,
        };
        if let Err(e) = event.emit(self.app) {
            tracing::debug!("Could not send launch progress: {e}");
        }
    }

    /// Starts the next step (after checking for a cancel).
    pub fn step(&mut self, kind: LaunchStep, label: impl Into<String>) -> AppResult<()> {
        self.check()?;
        self.step += 1;
        self.kind = kind;
        self.label = label.into();
        self.emit(LaunchStage::Running);
        Ok(())
    }

    pub fn finish(&self, stage: LaunchStage) {
        self.emit(stage);
    }

    pub fn app(&self) -> &AppHandle<R> {
        self.app
    }
}

/// A sender for progress from a worker thread (the run itself isn't `Send`).
pub fn progress_sender<R: tauri::Runtime>(run: &LaunchRun<'_, R>) -> impl Fn(f64) + Send + 'static {
    let app = run.app.clone();
    let (kind, step, total, label, world, server) = (run.kind, run.step, run.total, run.label.clone(), run.world.clone(), run.server.clone());
    let last = std::sync::Mutex::new(-1.0f64);
    move |percent: f64| {
        let mut l = last.lock().unwrap_or_else(|e| e.into_inner());
        if percent - *l < 1.0 && percent < 100.0 {
            return;
        }
        *l = percent;
        let _ = LaunchProgress {
            stage: LaunchStage::Running,
            step_kind: kind,
            step: step.max(1),
            total: total.max(step).max(1),
            label: label.clone(),
            world: world.clone(),
            server: server.clone(),
            percent: Some(percent.clamp(0.0, 100.0)),
            can_cancel: true,
        }
        .emit(&app);
    }
}
