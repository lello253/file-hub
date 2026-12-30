use std::path::Path;

#[cfg(target_os = "android")]
use jni::{objects::JObject, JavaVM};

/// Checks if All Files Access is granted on Android via MainActivity JNI bridge.
/// Falls back to probing `/storage/emulated/0` readability if JNI context is unavailable.
#[cfg(target_os = "android")]
pub fn check_android_all_files_access(storage_root: &Path) -> (bool, Option<i32>) {
    let jni_result = (|| -> Result<(bool, Option<i32>), String> {
        let ctx = ndk_context::android_context();
        let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) }
            .map_err(|e| format!("JavaVM init error: {e}"))?;
        let mut env = vm
            .attach_current_thread()
            .map_err(|e| format!("JNI attach error: {e}"))?;
        let activity = unsafe { JObject::from_raw(ctx.context().cast()) };
        if activity.is_null() {
            return Err("Android context is null".into());
        }

        let granted = env
            .call_method(&activity, "checkAllFilesAccess", "()Z", &[])
            .and_then(|v| v.z())
            .map_err(|e| {
                let _ = env.exception_clear();
                format!("checkAllFilesAccess JNI error: {e}")
            })?;

        let api_level = env
            .call_method(&activity, "getAndroidApiLevel", "()I", &[])
            .and_then(|v| v.i())
            .ok();
        let _ = env.exception_clear();

        // Important: do not drop global/borrowed context reference
        std::mem::forget(activity);
        Ok((granted, api_level))
    })();

    match jni_result {
        Ok(res) => res,
        Err(err) => {
            log::warn!("JNI permission probe fallback: {err}");
            let can_read = std::fs::read_dir(storage_root).is_ok();
            (can_read, None)
        }
    }
}

/// Triggers Android Settings -> All Files Access for this application via MainActivity.
#[cfg(target_os = "android")]
pub fn request_android_all_files_access() -> Result<bool, String> {
    let ctx = ndk_context::android_context();
    let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) }
        .map_err(|e| format!("JavaVM init error: {e}"))?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| format!("JNI attach error: {e}"))?;
    let activity = unsafe { JObject::from_raw(ctx.context().cast()) };
    if activity.is_null() {
        return Err("Android context non disponibile".into());
    }

    let result = env
        .call_method(&activity, "requestAllFilesAccess", "()Z", &[])
        .and_then(|v| v.z())
        .map_err(|e| {
            let _ = env.exception_clear();
            format!("Impossibile aprire le impostazioni permessi: {e}")
        });

    std::mem::forget(activity);
    result
}

/// Delegates opening a file to Android's native `Intent.ACTION_VIEW` + `FileProvider`.
#[cfg(target_os = "android")]
pub fn open_file_via_android_intent(path: &str) -> Result<String, String> {
    let ctx = ndk_context::android_context();
    let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) }
        .map_err(|e| format!("JavaVM init error: {e}"))?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| format!("JNI attach error: {e}"))?;
    let activity = unsafe { JObject::from_raw(ctx.context().cast()) };
    if activity.is_null() {
        return Err("Android context non disponibile".into());
    }

    let j_path = env
        .new_string(path)
        .map_err(|e| format!("JNI string error: {e}"))?;

    let call_res = env
        .call_method(
            &activity,
            "openFileNative",
            "(Ljava/lang/String;)Ljava/lang/String;",
            &[(&j_path).into()],
        )
        .and_then(|v| v.l());

    let output = match call_res {
        Ok(obj) => {
            let jstr: jni::objects::JString = obj.into();
            env.get_string(&jstr)
                .map(|s| s.to_string_lossy().into_owned())
                .map_err(|e| format!("JNI decode error: {e}"))
        }
        Err(e) => {
            let _ = env.exception_clear();
            Err(format!("Errore apertura Intent Android: {e}"))
        }
    };

    std::mem::forget(activity);

    match output {
        Ok(msg) if msg == "OK" => Ok("File aperto con l'app di sistema".into()),
        Ok(msg) if msg.starts_with("ERR:") => Err(msg.trim_start_matches("ERR:").to_string()),
        Ok(msg) => Ok(msg),
        Err(e) => Err(e),
    }
}

#[cfg(not(target_os = "android"))]
pub fn open_file_desktop(path: &Path) -> Result<String, String> {
    if !path.exists() {
        return Err(format!("File non trovato: {}", path.display()));
    }

    #[cfg(target_os = "linux")]
    let opener = "xdg-open";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(target_os = "windows")]
    let opener = "explorer";

    let status = std::process::Command::new(opener).arg(path).spawn();
    match status {
        Ok(_) => Ok(format!("Apertura avviata con {opener}")),
        Err(e) => Ok(format!(
            "Anteprima desktop simulata (impossibile avviare {opener}: {e})"
        )),
    }
}
