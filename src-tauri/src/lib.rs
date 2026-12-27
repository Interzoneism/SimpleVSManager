//! Tauri shell for Simple VS Manager. All real logic lives in `svsm-core`.

mod cloud_commands;
mod commands;
mod deps_commands;
mod error;
mod events;
mod install_links;
mod logging;
mod launch_run;
mod m5_commands;
mod moddb_commands;
mod modlist_commands;
mod protocol;
mod server_commands;
mod state;
mod suggest;
mod updater;
mod watcher;
mod world_commands;

#[cfg(test)]
mod e2e_tests;

use std::path::PathBuf;

use tauri::Manager;

/// The AppImage carries GTK from the oldest supported Ubuntu, and that GTK's Wayland backend
/// can crash on newer compositors (seen on Fedora: segfault in `wl_proxy_get_version` inside
/// the bundled libgdk). XWayland is always there on those desktops, so an AppImage started in
/// a Wayland session uses it unless the user picked a backend. Must run before any thread is
/// started and before GTK loads. The .deb/.rpm use the system's GTK and are left alone.
/// Returns whether it set the variable.
fn prefer_x11_in_appimage() -> bool {
    #[cfg(target_os = "linux")]
    {
        let set = |k: &str| std::env::var_os(k).is_some_and(|v| !v.is_empty());
        if set("APPIMAGE") && set("WAYLAND_DISPLAY") && set("DISPLAY") && !set("GDK_BACKEND") {
            std::env::set_var("GDK_BACKEND", "x11");
            // Tells the game launcher not to pass our choice on to the game.
            std::env::set_var(svsm_core::launch::FORCED_GDK_BACKEND_ENV, "1");
            return true;
        }
    }
    false
}

/// Single place that lists every command, so the app and the bindings exporter can't drift.
pub fn specta_builder() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::<tauri::Wry>::new()
        .commands(tauri_specta::collect_commands![
            commands::app_info,
            commands::get_environment,
            commands::refresh_environment,
            commands::set_game_directory,
            commands::select_flatpak,
            commands::clear_game_cache,
            commands::set_data_directory,
            commands::set_close_after_launch,
            commands::set_mod_shelves,
            commands::open_known_folder,
            commands::list_mods,
            commands::set_mods_active::<tauri::Wry>,
            commands::delete_mods::<tauri::Wry>,
            commands::reveal_mod,
            commands::open_mod_website,
            commands::launch_game::<tauri::Wry>,
            commands::cancel_launch,
            commands::set_custom_shortcut,
            commands::move_manager_folder,
            commands::restart_app,
            moddb_commands::moddb_status,
            moddb_commands::moddb_details,
            moddb_commands::update_preferences,
            moddb_commands::mod_cache_stats,
            moddb_commands::clear_mod_cache,
            moddb_commands::update_mods,
            moddb_commands::cancel_updates,
            moddb_commands::install_mod,
            deps_commands::fix_dependencies,
            moddb_commands::browse_facets,
            moddb_commands::browse_mods,
            moddb_commands::browse_thumbnails,
            moddb_commands::browse_card_reports,
            updater::manager_update,
            updater::install_manager_update,
            updater::manager_release_notes,
            moddb_commands::open_url,
            modlist_commands::list_modlists,
            modlist_commands::delete_modlists,
            modlist_commands::modlist_save_defaults,
            modlist_commands::save_modlist,
            modlist_commands::set_modlist_icon,
            modlist_commands::update_modlist_mods,
            modlist_commands::builder_versions,
            modlist_commands::save_built_modlist,
            modlist_commands::save_modlist_group,
            modlist_commands::resolve_group_conflict,
            modlist_commands::import_modlist,
            modlist_commands::export_modlist,
            modlist_commands::preview_modlist,
            modlist_commands::apply_modlist,
            modlist_commands::modlist_mod_cards,
            cloud_commands::cloud_status,
            cloud_commands::online_modlists,
            cloud_commands::hide_online,
            cloud_commands::save_online_copy,
            cloud_commands::sync_subscription,
            cloud_commands::unsubscribe,
            cloud_commands::set_modlist_upvote,
            cloud_commands::my_cloud_slots,
            cloud_commands::acknowledge_subscriber_notices,
            cloud_commands::publish_saved_modlist,
            cloud_commands::unpublish_modlist,
            cloud_commands::edit_published_modlist,
            cloud_commands::mod_reports,
            cloud_commands::submit_mod_report,
            cloud_commands::check_play_sessions,
            cloud_commands::move_cloud_identity,
            m5_commands::list_data_backups,
            m5_commands::create_data_backup::<tauri::Wry>,
            m5_commands::restore_data_backup::<tauri::Wry>,
            m5_commands::delete_data_backup,
            m5_commands::list_mod_configs,
            m5_commands::link_mod_config,
            m5_commands::read_mod_config,
            m5_commands::save_mod_config,
            m5_commands::change_profile,
            m5_commands::profile_game_versions,
            m5_commands::installable_game_versions,
            m5_commands::install_game_version,
            m5_commands::update_more_preferences,
            cloud_commands::answer_play_sessions,
            world_commands::list_worlds,
            world_commands::link_world_modlist,
            world_commands::launch_world::<tauri::Wry>,
            world_commands::restore_world_backup,
            world_commands::delete_world_backup,
            server_commands::public_servers,
            server_commands::saved_servers,
            server_commands::save_server,
            server_commands::delete_server,
            server_commands::set_server_favorite,
            server_commands::favorite_public_server,
            server_commands::downloaded_server_mods,
            server_commands::join_server::<tauri::Wry>,
            logging::log_from_ui,
            install_links::take_install_links,
            install_links::install_links_configurable,
            install_links::set_install_link_handler,
        ])
        .events(tauri_specta::collect_events![events::ModsChanged, events::UpdateProgress, events::ModlistProgress, events::BackupProgress, events::GameInstallProgress, events::LaunchProgress, install_links::InstallLinkReceived])
}

pub fn typescript_exporter() -> specta_typescript::Typescript {
    specta_typescript::Typescript::default()
        .header("// @ts-nocheck\n// Generated by tauri-specta. Do not edit; run `pnpm bindings`.")
        .bigint(specta_typescript::BigIntExportBehavior::Number)
}

/// `ui/src/bindings.ts`, resolved from this crate's folder so it works from any cwd.
pub fn bindings_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ui/src/bindings.ts")
}

pub use logging::APP_LOGS_DIR;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let forced_x11 = prefer_x11_in_appimage();
    logging::init();
    if forced_x11 {
        tracing::info!("AppImage on Wayland: using GDK_BACKEND=x11 (set GDK_BACKEND=wayland to override)");
    }

    let builder = specta_builder();

    #[cfg(debug_assertions)]
    if let Err(e) = builder.export(typescript_exporter(), bindings_path()) {
        tracing::warn!("Could not export TypeScript bindings: {e}");
    }

    let app = tauri::Builder::default()
        // Must be registered first so a second launch focuses the running window. A second
        // launch by a 1-click install link hands its link to this one.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            install_links::accept(app, args.iter().skip(1));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let app = app.plugin(tauri_plugin_updater::Builder::new().pubkey(updater::PUBKEY.trim()).build());
    app.manage(state::AppState::new())
        .manage(install_links::PendingLinks::default())
        .register_uri_scheme_protocol("svsm", protocol::handle)
        .invoke_handler({
            let handler = builder.invoke_handler();
            move |invoke| {
                logging::log_invoke(&invoke);
                handler(invoke)
            }
        })
        .setup(move |app| {
            builder.mount_events(app);
            logging::log_environment(&app.state::<state::AppState>().environment());
            install_links::accept(app.handle(), std::env::args().skip(1));
            let handle = app.handle().clone();
            std::thread::spawn(move || install_links::register_on_startup(&handle.state::<state::AppState>()));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Simple VS Manager")
        .run(|_app, _event| {
            // macOS hands over links as an "open URLs" event instead of an argument.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                install_links::accept(_app, urls.iter().map(|u| u.to_string()));
            }
        });
}
