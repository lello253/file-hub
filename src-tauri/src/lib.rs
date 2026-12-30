mod android_bridge;
mod commands;
mod converter;
mod indexer;
mod models;

use converter::ConverterState;
use indexer::FileHubState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = FileHubState::initialize();
    let converter_state = ConverterState::initialize(&state.storage_root);

    tauri::Builder::default()
        .manage(state)
        .manage(converter_state)
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // Do NOT spawn storage indexing synchronously here before WebView loads
            // or before MANAGE_EXTERNAL_STORAGE is checked; indexing starts cleanly
            // inside Tauri's async runtime once permission is verified.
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
            converter::get_converter_settings,
            converter::save_converter_settings,
            converter::test_remote_server,
            converter::get_convert_capabilities,
            converter::start_convert_job,
            converter::start_link_job,
            converter::cancel_convert_job,
            converter::read_text_for_convert,
            converter::save_svg_png,
        ])
        .run(tauri::generate_context!())
        .expect("error while building File Hub Tauri application");
}
