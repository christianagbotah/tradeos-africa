// Preserve actionable startup diagnostics instead of silently terminating.
#[cfg(target_os = "windows")]
fn show_startup_error() {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut core::ffi::c_void, text: *const u16, title: *const u16, flags: u32) -> i32;
    }
    let text: Vec<u16> = "TradeOS Africa could not start. Please contact support. Do not delete your application data or unsynchronized transactions. Check Microsoft Edge WebView2 Runtime and share the Windows Application event error with support.".encode_utf16().chain(Some(0)).collect();
    let title: Vec<u16> = "TradeOS Africa — startup error".encode_utf16().chain(Some(0)).collect();
    // Fixed local strings; no credentials, remote data, or shell execution.
    unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 0x10); }
}

#[cfg(not(target_os = "windows"))]
fn show_startup_error() {}

fn main() -> std::process::ExitCode {
    match std::panic::catch_unwind(tradeos_desktop_lib::run) {
        Ok(Ok(())) => std::process::ExitCode::SUCCESS,
        Ok(Err(error)) => {
            eprintln!("TradeOS desktop native startup/runtime error: {error}");
            show_startup_error();
            std::process::ExitCode::FAILURE
        }
        Err(_) => {
            eprintln!("TradeOS desktop native runtime panic");
            show_startup_error();
            std::process::ExitCode::FAILURE
        }
    }
}
