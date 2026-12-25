//! The phone's side of the app (docs/phone.md): the page calls PhonePlugin.kt straight, as `plugin:phone|<command>`; what it may
//! call is listed in build.rs.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Runtime;

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("phone")
        .setup(|_app, api| {
            api.register_android_plugin("com.venari.fonema", "PhonePlugin")?;
            Ok(())
        })
        .build()
}
