//! Starting the game. Always passes `--dataPath` so the game uses the folder the manager is
//! showing (as the WPF app does).

use std::path::Path;
use std::process::{Command, Stdio};

use crate::error::{CoreError, CoreResult};
use crate::platform::Os;

/// Environment variables an AppImage sets for its own bundled libraries. The game must not
/// inherit them or it may load our libraries instead of the system's.
const APPIMAGE_ENV: &[&str] = &["APPIMAGE", "APPDIR", "OWD", "ARGV0", "LD_LIBRARY_PATH", "LD_PRELOAD", "GDK_PIXBUF_MODULE_FILE", "GIO_MODULE_DIR", "GTK_PATH", "GTK_EXE_PREFIX", "GTK_DATA_PREFIX", "GSETTINGS_SCHEMA_DIR", "PYTHONHOME", "PERLLIB", "QT_PLUGIN_PATH", "XDG_DATA_DIRS"];

/// Set by the app when it chose `GDK_BACKEND=x11` itself (AppImage on Wayland), so the game
/// gets the user's own environment back.
pub const FORCED_GDK_BACKEND_ENV: &str = "SVSM_FORCED_GDK_BACKEND";

fn restore_host_environment(cmd: &mut Command) {
    if std::env::var_os("APPIMAGE").is_some() {
        for key in APPIMAGE_ENV {
            cmd.env_remove(key);
        }
        if std::env::var_os(FORCED_GDK_BACKEND_ENV).is_some() {
            cmd.env_remove("GDK_BACKEND").env_remove(FORCED_GDK_BACKEND_ENV);
        }
    }
}

/// Builds the launch command for a game executable.
pub fn game_command(os: Os, executable: &Path, data_dir: &Path) -> Command {
    game_command_with(os, executable, data_dir, &[])
}

/// The game's arguments to open a world straight away. The game puts the value after its own
/// `Saves` folder and adds `.vcdbs` itself, so it gets the world's name only
/// (`--openWorld "My World"`). A full path ends up as `Saves\C:\...` and a name with the
/// extension makes a new, empty `My World.vcdbs.vcdbs`.
pub fn open_world_args(save: &Path) -> Vec<std::ffi::OsString> {
    let is_save = save.extension().is_some_and(|x| x.eq_ignore_ascii_case(crate::worlds::SAVE_EXTENSION));
    let name = if is_save { save.file_stem() } else { save.file_name() };
    vec!["--openWorld".into(), name.map(|n| n.to_owned()).unwrap_or_else(|| save.as_os_str().to_owned())]
}

/// [`game_command`] with extra game arguments (such as [`open_world_args`]).
pub fn game_command_with(os: Os, executable: &Path, data_dir: &Path, extra: &[std::ffi::OsString]) -> Command {
    // macOS: start the bundle through LaunchServices (`open`), so Gatekeeper, the Dock and
    // App Translocation treat it like a normal app start.
    if os == Os::Macos {
        if let Some(bundle) = app_bundle_of(executable) {
            let mut cmd = Command::new("/usr/bin/open");
            cmd.arg("-a").arg(bundle).arg("--args").arg("--dataPath").arg(data_dir).args(extra);
            cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            return cmd;
        }
    }
    let mut cmd = Command::new(executable);
    if let Some(dir) = executable.parent() {
        cmd.current_dir(dir);
    }
    cmd.arg("--dataPath").arg(data_dir).args(extra);
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());

    if os == Os::Linux {
        restore_host_environment(&mut cmd);
    }
    detach(&mut cmd);
    cmd
}

/// `X.app` for `X.app/Contents/MacOS/<exe>`.
fn app_bundle_of(executable: &Path) -> Option<&Path> {
    let macos = executable.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    (macos.file_name()? == "MacOS" && contents.file_name()? == "Contents" && bundle.extension()? .eq_ignore_ascii_case("app")).then_some(bundle)
}

/// Launches the game and returns without waiting. The child keeps running if we exit.
pub fn launch_game(os: Os, executable: &Path, data_dir: &Path) -> CoreResult<()> {
    launch_game_with(os, executable, data_dir, &[])
}

/// [`launch_game`] with extra game arguments.
pub fn launch_game_with(os: Os, executable: &Path, data_dir: &Path, extra: &[std::ffi::OsString]) -> CoreResult<()> {
    if !executable.is_file() {
        return Err(CoreError::io(executable, std::io::Error::new(std::io::ErrorKind::NotFound, "game executable not found")));
    }
    std::fs::create_dir_all(data_dir).map_err(|e| CoreError::io(data_dir, e))?;
    spawn_logged(game_command_with(os, executable, data_dir, extra)).map_err(|e| CoreError::io(executable, e))
}

/// A command as one line, each argument quoted when it has spaces: what the log shows, so a
/// wrong argument (such as a bad save path) is visible. A server password (the value after
/// `--pw`) is replaced with `***`: people share the log file when asking for help.
pub fn command_line(cmd: &Command) -> String {
    let quote = |s: &std::ffi::OsStr| {
        let s = s.to_string_lossy();
        if s.is_empty() || s.contains(char::is_whitespace) || s.contains('"') {
            format!("\"{}\"", s.replace('"', "\\\""))
        } else {
            s.into_owned()
        }
    };
    let mut after_pw = false;
    let args = cmd.get_args().map(|a| {
        let hidden = std::mem::replace(&mut after_pw, a == "--pw");
        if hidden { "***".to_string() } else { quote(a) }
    });
    std::iter::once(quote(cmd.get_program())).chain(args).collect::<Vec<_>>().join(" ")
}

/// Starts `cmd` and writes its command line, working folder and process id (or the error)
/// to the log.
fn spawn_logged(mut cmd: Command) -> std::io::Result<()> {
    let line = command_line(&cmd);
    let dir = cmd.get_current_dir().map(|d| format!(" (in {})", d.display())).unwrap_or_default();
    match cmd.spawn() {
        Ok(child) => {
            tracing::info!("Started the game, process {}: {line}{dir}", child.id());
            Ok(())
        }
        Err(e) => {
            tracing::error!("Could not start the game: {e}. Command: {line}{dir}");
            Err(e)
        }
    }
}

/// Flathub id of the Vintage Story Flatpak.
pub const FLATPAK_ID: &str = "at.vintagestory.VintageStory";

/// Ask Flatpak itself so user, system and additional installations all work.
pub fn flatpak_location(host: &crate::HostEnv) -> Option<std::path::PathBuf> {
    if host.os != Os::Linux || Os::current() != Os::Linux || host.home != dirs::home_dir() {
        return None;
    }
    let mut cmd = Command::new("flatpak");
    restore_host_environment(&mut cmd);
    let output = cmd.args(["info", "--show-location", FLATPAK_ID]).output().ok()?;
    let path = std::path::PathBuf::from(std::str::from_utf8(&output.stdout).ok()?.trim());
    (output.status.success() && path.is_absolute()).then_some(path)
}

pub fn is_flatpak_path(path: &Path) -> bool {
    path.ancestors().any(|p| p.file_name().is_some_and(|n| n == FLATPAK_ID)
        && p.parent().is_some_and(|parent| parent.ends_with("app") && !parent.ends_with(".var/app")))
}

/// The command that starts the Flatpak with our data folder.
pub fn flatpak_command(data_dir: &Path) -> Command {
    flatpak_command_with(data_dir, &[])
}

/// [`flatpak_command`] with extra game arguments.
pub fn flatpak_command_with(data_dir: &Path, extra: &[std::ffi::OsString]) -> Command {
    let mut cmd = Command::new("flatpak");
    cmd.arg("run");
    // The sandbox already owns its private folder. Grant only the selected external
    // profile, for this invocation, before the app id and the game's own arguments.
    let private = std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".var/app").join(FLATPAK_ID));
    if !private.is_some_and(|p| data_dir.starts_with(p)) {
        let mut grant = std::ffi::OsString::from("--filesystem=");
        grant.push(data_dir);
        cmd.arg(grant);
    }
    cmd.arg(FLATPAK_ID).arg("--dataPath").arg(data_dir).args(extra);
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    restore_host_environment(&mut cmd);
    detach(&mut cmd);
    cmd
}

/// Starts the Flatpak version of the game.
pub fn launch_flatpak(data_dir: &Path, extra: &[std::ffi::OsString]) -> CoreResult<()> {
    std::fs::create_dir_all(data_dir).map_err(|e| CoreError::io(data_dir, e))?;
    let resolved = data_dir.canonicalize().map_err(|e| CoreError::io(data_dir, e))?;
    let home = std::env::var_os("HOME").and_then(|p| Path::new(&p).canonicalize().ok());
    if resolved.parent().is_none() || home.as_ref().is_some_and(|h| h.starts_with(&resolved)) || resolved.to_string_lossy().contains(':') {
        return Err(CoreError::io(data_dir, std::io::Error::other("Choose a dedicated Flatpak profile folder without a colon.")));
    }
    spawn_logged(flatpak_command_with(&resolved, extra)).map_err(|e| CoreError::io(Path::new("flatpak"), e))
}

/// Linux: starts a `.desktop` shortcut with `gio launch` (opening it would usually show it
/// in a text editor instead).
pub fn launch_desktop_entry(entry: &Path) -> CoreResult<()> {
    let mut cmd = Command::new("gio");
    cmd.arg("launch").arg(entry);
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    restore_host_environment(&mut cmd);
    detach(&mut cmd);
    spawn_logged(cmd).map_err(|e| CoreError::io(entry, std::io::Error::new(e.kind(), format!("gio launch failed: {e}"))))
}

#[cfg(windows)]
fn detach(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
}

#[cfg(unix)]
fn detach(cmd: &mut Command) {
    use std::os::unix::process::CommandExt;
    // New process group: closing the manager (or its terminal) doesn't signal the game.
    cmd.process_group(0);
}

#[cfg(not(any(windows, unix)))]
fn detach(_cmd: &mut Command) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logged_command_line_hides_the_server_password() {
        let extra = crate::servers::connect_args("play.example.com", Some("hunter2 secret"));
        let cmd = game_command_with(Os::Linux, Path::new("/games/vs/Vintagestory"), Path::new("/data"), &extra);
        let line = command_line(&cmd);
        assert!(!line.contains("hunter2"), "{line}");
        assert!(line.ends_with("--connect play.example.com --pw ***"), "{line}");
        // The game itself still gets the password.
        assert!(cmd.get_args().any(|a| a == "hunter2 secret"));
    }

    #[test]
    fn command_has_data_path() {
        let cmd = game_command(Os::Linux, Path::new("/games/vs/Vintagestory"), Path::new("/data"));
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(args, ["--dataPath", "/data"]);
        assert_eq!(cmd.get_current_dir(), Some(Path::new("/games/vs")));
    }

    #[test]
    fn macos_bundle_starts_through_open() {
        let cmd = game_command(Os::Macos, Path::new("/Applications/Vintagestory.app/Contents/MacOS/Vintagestory"), Path::new("/data"));
        assert_eq!(cmd.get_program(), "/usr/bin/open");
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(args, ["-a", "/Applications/Vintagestory.app", "--args", "--dataPath", "/data"]);
        // A plain executable still starts directly.
        let cmd = game_command(Os::Macos, Path::new("/games/vs/Vintagestory"), Path::new("/data"));
        assert_eq!(cmd.get_program(), "/games/vs/Vintagestory");
    }

    #[test]
    fn command_line_quotes_arguments_with_spaces() {
        let save = Path::new("/data/Saves/My World.vcdbs");
        let cmd = game_command_with(Os::Linux, Path::new("/games/vs/Vintagestory"), Path::new("/data"), &open_world_args(save));
        assert_eq!(command_line(&cmd), r#"/games/vs/Vintagestory --dataPath /data --openWorld "My World""#);
    }

    #[test]
    fn open_world_adds_the_save_file() {
        let save = Path::new("/data/Saves/My World.vcdbs");
        let cmd = game_command_with(Os::Linux, Path::new("/games/vs/Vintagestory"), Path::new("/data"), &open_world_args(save));
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(args, ["--dataPath", "/data", "--openWorld", "My World"], "only the name: the game adds its Saves folder and .vcdbs");
        // Dots in the name stay.
        assert_eq!(open_world_args(Path::new("/data/Saves/v1.2 world.VCDBS"))[1], "v1.2 world");
        let cmd = flatpak_command_with(Path::new("/data"), &open_world_args(save));
        assert_eq!(cmd.get_args().count(), 7);
    }

    #[test]
    fn flatpak_command_passes_the_data_path() {
        let cmd = flatpak_command(Path::new("/data"));
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(cmd.get_program(), "flatpak");
        assert_eq!(args, ["run", "--filesystem=/data", FLATPAK_ID, "--dataPath", "/data"]);
    }

    #[test]
    fn flatpak_grants_only_the_profile_and_keeps_game_arguments() {
        let path = Path::new("/games/My VS profile");
        let cmd = flatpak_command_with(path, &["--connect".into(), "example.org".into()]);
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(args, ["run", "--filesystem=/games/My VS profile", FLATPAK_ID, "--dataPath", "/games/My VS profile", "--connect", "example.org"]);
    }

    #[test]
    fn missing_executable_is_an_error() {
        assert!(launch_game(Os::current(), Path::new("/no/such/Vintagestory"), Path::new("/tmp")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn launches_a_detached_process() {
        let t = tempfile::tempdir().unwrap();
        let exe = t.path().join("Vintagestory");
        let marker = t.path().join("ran");
        std::fs::write(&exe, format!("#!/bin/sh\necho \"$@\" > '{}'\n", marker.display())).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        launch_game(Os::Linux, &exe, &t.path().join("data")).unwrap();
        for _ in 0..50 {
            if marker.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let args = std::fs::read_to_string(&marker).unwrap();
        assert!(args.starts_with("--dataPath "));
    }
}
