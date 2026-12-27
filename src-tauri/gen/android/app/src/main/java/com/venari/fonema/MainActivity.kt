package com.venari.fonema

import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  companion object {
    /** This process has had a window. */
    @Volatile var opened = false
    /** The window is on screen. */
    @Volatile var shown = false
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    opened = true
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onStart() { shown = true; super.onStart() }
  override fun onStop() { shown = false; super.onStop() }

  /** Tauri ends the whole process with its window, often before the player hears that the app was swiped away. */
  override fun onDestroy() {
    PlaybackService.windowGoes()
    if (isFinishing && !PlaybackService.otherWindow(this)) PlaybackService.end()
    super.onDestroy()
  }
}
