// TradeOS Africa desktop application — native entry point.
//
// Plugins:
//   tauri-plugin-store: ordinary non-secret app state (business/branch/prefs)
//   tauri-plugin-stronghold: SECURE secret storage for auth credentials
//
// Native credential architecture:
//   1. On first native launch, generate a cryptographically random 32-byte
//      vault secret.
//   2. Store that secret in the OS credential manager (Windows Credential
//      Manager, macOS Keychain, Linux secret service) via the `keyring` crate.
//   3. The JS layer calls the `get_vault_secret` Tauri command to retrieve
//      the per-installation secret, then passes it to Stronghold.load().
//   4. Stronghold uses Argon2id (with a per-install salt file) to derive the
//      snapshot encryption key from the vault secret.
//   5. Auth tokens (access/refresh) are stored inside the Stronghold snapshot.
//   6. If the OS credential manager is unavailable, the command returns an
//      error and the JS layer refuses to persist (fail-closed).

use rand::RngCore;
use std::fs;
use tauri::Manager;

const KEYRING_SERVICE: &str = "tradeos-desktop";
const KEYRING_ACCOUNT: &str = "stronghold-vault-secret";
const SALT_FILENAME: &str = "stronghold-salt.bin";

/// Read or create the per-installation Argon2 salt.
/// Stored at <app_local_data_dir>/stronghold-salt.bin.
///
/// FAIL-CLOSED: returns an error if:
///   - the app-local data directory cannot be resolved
///   - the directory cannot be created
///   - a new salt cannot be written to disk
///   - an existing salt file is present but unreadable/corrupt
///
/// Never falls back to the current working directory.
/// Never continues with an ephemeral salt.
fn resolve_stronghold_salt(app: &tauri::AppHandle) -> Result<Vec<u8>, String> {
    let data_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Failed to resolve app local data directory: {e}"))?;
    let salt_path = data_dir.join(SALT_FILENAME);

    // Try to read an existing salt
    match fs::read(&salt_path) {
        Ok(salt) => {
            if salt.len() >= 16 {
                return Ok(salt);
            }
            // Salt file exists but is too short — corrupt
            return Err(format!(
                "Persisted Stronghold salt at {:?} is corrupt ({} bytes, expected >= 16)",
                salt_path,
                salt.len()
            ));
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            // First launch — generate and persist a new salt
        }
        Err(e) => {
            // File exists but can't be read — explicit error
            return Err(format!("Failed to read Stronghold salt at {:?}: {e}", salt_path));
        }
    }

    // Generate a new 32-byte salt
    let mut salt = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut salt);
    let salt_vec = salt.to_vec();

    // Create the directory (fail if it can't be created)
    fs::create_dir_all(&data_dir)
        .map_err(|e| format!("Failed to create app data directory {:?}: {e}", data_dir))?;

    // Write the salt (fail if it can't be written)
    fs::write(&salt_path, &salt_vec)
        .map_err(|e| format!("Failed to write Stronghold salt to {:?}: {e}", salt_path))?;

    Ok(salt_vec)
}

/// Tauri command: get or create the per-installation Stronghold vault secret.
///
/// Returns the secret as a hex string. On first launch, generates a random
/// 32-byte secret and stores it in the OS credential manager.
// Serialize keyring operations and keep blocking OS calls off the WebView UI thread.
static VAULT_ACCESS: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[tauri::command]
async fn get_vault_secret(app: tauri::AppHandle) -> Result<String, String> {
    eprintln!("TRADEOS_STARTUP credential_begin");
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _guard = VAULT_ACCESS.lock().map_err(|_| "Credential store unavailable".to_string())?;
        load_or_create_vault_secret(&app)
    }).await.map_err(|_| "Credential worker failed".to_string())?;
    eprintln!("TRADEOS_STARTUP credential_{}", if result.is_ok() { "ready" } else { "failed" });
    result
}

fn load_or_create_vault_secret(app: &tauri::AppHandle) -> Result<String, String> {
    if !cfg!(any(target_os = "windows", target_os = "macos")) {
        return Err("Native secure credential storage is unsupported on this platform.".into());
    }
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|e| format!("OS credential store unavailable: {e}"))?;

    match entry.get_password() {
        Ok(secret) => {
            if secret.len() != 64 || !secret.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err("OS credential store returned an invalid vault secret".to_string());
            }
            Ok(secret)
        }
        Err(keyring::Error::NoEntry) => {
            // Never generate a new secret over a pre-existing encrypted snapshot.
            // A lost or inaccessible key needs recovery, not silent replacement.
            let snapshot = app.path().app_data_dir()
                .map_err(|_| "Secure storage location unavailable".to_string())?
                .join("tradeos-session.hold");
            match fs::symlink_metadata(&snapshot) {
                Ok(_) => return Err("Existing encrypted session requires credential recovery.".into()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
                Err(_) => return Err("Existing encrypted session could not be checked.".into()),
            }
            let mut bytes = [0u8; 32];
            rand::thread_rng().fill_bytes(&mut bytes);
            let secret = hex_encode(bytes);
            entry
                .set_password(&secret)
                .map_err(|e| format!("Failed to persist vault secret to OS credential store: {e}"))?;
            Ok(secret)
        }
        Err(e) => Err(format!("OS credential store read failed: {e}")),
    }
}

/// Tauri command: delete the per-installation vault secret (full credential wipe).
#[tauri::command]
fn delete_vault_secret() -> Result<(), String> {
    let _guard = VAULT_ACCESS.lock().map_err(|_| "Credential store unavailable".to_string())?;
    if !cfg!(any(target_os = "windows", target_os = "macos")) {
        return Err("Native secure credential storage is unsupported on this platform.".into());
    }
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|e| format!("OS credential store unavailable: {e}"))?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Failed to delete vault secret: {e}")),
    }
}

/// Minimal hex encoder (avoids adding the `hex` crate as a dependency).
fn hex_encode(bytes: [u8; 32]) -> String {
    let mut s = String::with_capacity(64);
    for b in &bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

// Only a verified provider payment page may leave the privileged webview.
fn verified_payment_url(raw: &str) -> Result<tauri::Url, String> {
    if raw.len() > 4096 || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Invalid payment page.".into());
    }
    let url = tauri::Url::parse(raw).map_err(|_| "Invalid payment page.")?;
    if url.scheme() != "https" || url.host_str() != Some("pay.hubtel.com")
        || !url.username().is_empty() || url.password().is_some()
        || url.port().is_some() || url.fragment().is_some() {
        return Err("Untrusted payment page.".into());
    }
    Ok(url)
}

#[tauri::command]
fn open_verified_payment_page(url: String) -> Result<(), String> {
    let verified = verified_payment_url(&url)?;
    // The Rust-only opener exposes no broad shell or path capability.
    tauri_plugin_opener::open_url(verified.as_str(), None::<&str>)
        .map_err(|_| "Payment page could not be opened in the system browser.".into())
}

#[cfg(test)]
mod payment_url_tests {
    use super::verified_payment_url;
    #[test]
    fn only_official_https_payment_host() {
        assert!(verified_payment_url("https://pay.hubtel.com/checkout/example").is_ok());
        for invalid in [
            "http://pay.hubtel.com/a", "https://pay.hubtel.com.evil.test/a",
            "https://pay.hubtel.com@evil.test/a", "https://user@pay.hubtel.com/a",
            "https://pay.hubtel.com:444/a", "https://pay.hubtel.com/a#fragment",
            "file:///tmp/a", "javascript:alert(1)", "https://pay.hubtel.com/a b",
        ] { assert!(verified_payment_url(invalid).is_err(), "accepted {invalid}"); }
    }
}

// Fixed diagnostic milestones only; never accept arbitrary text or record secrets.
#[tauri::command]
fn report_desktop_startup(phase: String) -> Result<(), String> {
    match phase.as_str() {
        "credential_request" | "credential_request_failed" | "snapshot_path_failed" |
        "snapshot_load_failed" | "snapshot_client_failed" |
        "snapshot_begin" | "snapshot_open" | "snapshot_ready" | "snapshot_failed" => {
            eprintln!("TRADEOS_STARTUP {}", phase);
            Ok(())
        }
        _ => Err("Unknown startup phase".into()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() -> tauri::Result<()> {
    eprintln!("TRADEOS_STARTUP builder_begin");
    // The salt is resolved at startup and stored in a thread-local so the
    // Stronghold KDF closure can access it without an AppHandle reference.
    use std::sync::OnceLock;
    static SALT: OnceLock<Vec<u8>> = OnceLock::new();

    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::default().build())
        .setup(|app| {
            eprintln!("TRADEOS_STARTUP setup_begin");
            match resolve_stronghold_salt(&app.handle()) {
                Ok(salt) => {
                    let _ = SALT.set(salt);
                    eprintln!("TRADEOS_STARTUP salt_ready");
                    // Construct the existing configured window only after persisted salt setup.
                    // This also separates native WebView startup from credential initialization.
                    let config = app.config().app.windows.first().ok_or("Main window configuration missing")?;
                    eprintln!("TRADEOS_STARTUP window_begin");
                    let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), config)?;
                    eprintln!("TRADEOS_STARTUP window_builder_ready");
                    let _window = builder.build()?;
                    eprintln!("TRADEOS_STARTUP window_ready");
                    Ok(())
                }
                Err(e) => {
                    eprintln!("TradeOS desktop initialization failed: {e}");
                    Err(e.into())
                }
            }
        })
        .plugin(tauri_plugin_stronghold::Builder::new(|password| {
            // Argon2id KDF with per-installation salt.
            use argon2::{hash_raw, Config, Variant, Version};

            let salt = SALT.get().cloned().unwrap_or_else(|| {
                // FAIL-CLOSED: no persisted salt means initialization failed.
                // Do NOT generate an ephemeral salt — that would allow
                // Stronghold to initialize with a key that can never decrypt
                // the snapshot on restart, silently losing credentials.
                // Instead, return a zero-length salt which will cause
                // Argon2 to error, surfacing the failure explicitly.
                Vec::new()
            });

            if salt.is_empty() {
                panic!("TradeOS desktop: Stronghold salt was not initialized. The application must fail to start rather than use an ephemeral salt.");
            }

            let config = Config {
                lanes: 4,
                mem_cost: 10_000,
                time_cost: 10,
                variant: Variant::Argon2id,
                version: Version::Version13,
                ..Default::default()
            };

            eprintln!("TRADEOS_STARTUP kdf_begin");
            let key = hash_raw(password.as_ref(), &salt, &config)
                .expect("failed to derive Stronghold key via Argon2id");
            eprintln!("TRADEOS_STARTUP kdf_ready");
            key.to_vec()
        })
        .build())
        .invoke_handler(tauri::generate_handler![get_vault_secret, delete_vault_secret, open_verified_payment_page, report_desktop_startup])
        .run(tauri::generate_context!())
}
