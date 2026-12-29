//! A picture of Fonema's own window, taken by the webview itself: never of the screen or of other windows.

/// Bigger than any window's JPEG; a report is refused above it anyway.
#[cfg(windows)]
const MAX_BYTES: usize = 32 << 20;

#[cfg(windows)]
pub async fn take(window: tauri::WebviewWindow) -> Result<Vec<u8>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |webview| {
            let answer = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
            let send = move |result: windows::core::Result<Vec<u8>>| {
                if let Some(tx) = answer.lock().expect("picture lock").take() {
                    let _ = tx.send(result.map_err(|e| e.message()));
                }
            };
            // SAFETY: Tauri runs this on the window's thread, which owns the webview.
            if let Err(e) = unsafe { start(&webview, send.clone()) } {
                send(Err(e));
            }
        })
        .map_err(|e| e.to_string())?;
    rx.await.map_err(|_| "The window closed".to_string())?
}

#[cfg(windows)]
unsafe fn start(
    webview: &tauri::webview::PlatformWebview,
    done: impl Fn(windows::core::Result<Vec<u8>>) + 'static,
) -> windows::core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG;
    use windows::Win32::UI::Shell::SHCreateMemStream;

    unsafe {
        let view = webview.controller().CoreWebView2()?;
        let stream = SHCreateMemStream(None).ok_or_else(windows::core::Error::from_thread)?;
        let written = stream.clone();
        let handler = webview2_com::CapturePreviewCompletedHandler::create(Box::new(move |result| {
            done(result.and_then(|()| read(&written)));
            Ok(())
        }));
        view.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG, &stream, &handler)
    }
}

#[cfg(windows)]
unsafe fn read(stream: &windows::Win32::System::Com::IStream) -> windows::core::Result<Vec<u8>> {
    use windows::Win32::System::Com::{STREAM_SEEK_END, STREAM_SEEK_SET};

    let mut size = 0;
    unsafe {
        stream.Seek(0, STREAM_SEEK_END, Some(&mut size))?;
        stream.Seek(0, STREAM_SEEK_SET, None)?;
        let mut bytes = vec![0; (size as usize).min(MAX_BYTES)];
        let mut got = 0;
        stream.Read(bytes.as_mut_ptr().cast(), bytes.len() as u32, Some(&mut got)).ok()?;
        bytes.truncate(got as usize);
        Ok(bytes)
    }
}

#[cfg(not(windows))]
pub async fn take(_window: tauri::WebviewWindow) -> Result<Vec<u8>, String> {
    Err("Only on Windows".into())
}
