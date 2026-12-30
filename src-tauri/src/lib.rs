mod android_bridge;
mod commands;
mod indexer;
mod models;

use indexer::FileHubState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = FileHubState::initialize();

    tauri::Builder::default()
        .manage(state)
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // Kick off initial background storage indexing right on app startup
            let hub_state = app.state::<FileHubState>();
            hub_state.spawn_background_index();

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::check_storage_permission,
            commands::request_storage_permission,
            commands::set_mock_permission,
            commands::refresh_index,
            commands::list_directory,
            commands::get_smart_inbox,
            commands::search_files,
            commands::get_storage_stats,
            commands::delete_files,
            commands::move_file,
            commands::rename_file,
            commands::create_folder,
            commands::open_file_native,
        ])
        .run(tauri::generate_context!())
        .expect("error while building File Hub Tauri application");
}
