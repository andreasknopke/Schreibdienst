#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::webview::PageLoadEvent;
use tauri::{command, Manager, WebviewWindow};

// Voll- und Mini-Groessen (logische Pixel).
const FULL_W: f64 = 1100.0;
const FULL_H: f64 = 760.0;
const MINI_W: f64 = 360.0;
const MINI_H: f64 = 140.0;

/// Wechselt zwischen Voll-UI ('full') und kompaktem Mini-Panel ('mini').
#[command]
fn set_mode(window: WebviewWindow, mode: String) -> tauri::Result<()> {
    match mode.as_str() {
        "mini" => {
            let _ = window.set_resizable(true);
            window.set_size(tauri::LogicalSize::new(MINI_W, MINI_H))?;
        }
        _ => {
            window.set_size(tauri::LogicalSize::new(FULL_W, FULL_H))?;
            let _ = window.set_resizable(true);
        }
    }
    Ok(())
}

/// Always-on-Top des Fensters an-/abschalten.
#[command]
fn toggle_topmost(window: WebviewWindow, on: bool) -> tauri::Result<()> {
    window.set_always_on_top(on)
}

/// Randloses Fenster per Maus ziehen (UI ruft dies beim Ziehen der Pseudo-Titelleiste).
#[command]
fn start_drag(window: WebviewWindow) -> tauri::Result<()> {
    window.start_dragging()
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            // Fenster von Anfang an topmost halten (zusaetzlich zur conf,
            // damit der Zustand auch nach Rebuilds garantiert stimmt).
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_always_on_top(true);
            }
            Ok(())
        })
        // Fenster erst anzeigen, wenn die URL geladen ist (kein weisser Flash).
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) {
                let _ = webview.show();
            }
        })
        .invoke_handler(tauri::generate_handler![set_mode, toggle_topmost, start_drag])
        .run(tauri::generate_context!())
        .expect("Fehler beim Start der Schreibdienst-Shell");
}
