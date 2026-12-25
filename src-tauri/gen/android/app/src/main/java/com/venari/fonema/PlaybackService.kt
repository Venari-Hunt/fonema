package com.venari.fonema

import android.app.PendingIntent
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import java.io.File
import kotlin.system.exitProcess
import org.json.JSONObject

/**
 * Plays the book, also with the screen off (docs/phone.md). The page's own timers sleep then, so what must not stop is done
 * here: writing down the place, and the sleep timer.
 */
class PlaybackService : MediaSessionService() {
  companion object {
    /** Where the place in the open book is written; empty = no book. */
    @Volatile var placeFile = ""
    /** SystemClock.elapsedRealtime() the sleep timer ends at, 0 = none; and the place in the book it ends at, or -1. */
    @Volatile var sleepAt = 0L
    @Volatile var sleepAtPlace = -1L
    @Volatile var sleepFades = true
    /** The volume the reader set: a fade goes down from it and back to it. */
    @Volatile var volume = 1f
    private const val FADE = 10_000L
    private const val BACK = 30_000L

    /** One writer per file, so a folder kept in step with the PC never has two versions of it (src-tauri/src/place.rs). */
    fun writePlace(ms: Long) {
      val path = placeFile
      if (path.isEmpty()) return
      try {
        val tmp = File("$path.tmp")
        tmp.writeText(JSONObject().put("position", ms / 1000.0).put("at", System.currentTimeMillis()).toString())
        tmp.renameTo(File(path))
      } catch (_: Exception) {
        // the folder can be gone (a card taken out): the page still has the place
      }
    }
  }

  private var session: MediaSession? = null
  private val main = Handler(Looper.getMainLooper())
  private var written = 0L

  private val tick = object : Runnable {
    override fun run() {
      val p = session?.player ?: return
      if (p.isPlaying) {
        val now = SystemClock.elapsedRealtime()
        if (now - written > 10_000) { written = now; writePlace(p.currentPosition) }
        sleep(p, now)
      }
      main.postDelayed(this, 250)
    }
  }

  private fun sleep(p: Player, now: Long) {
    val left = when {
      sleepAt > 0 -> sleepAt - now
      sleepAtPlace >= 0 -> ((sleepAtPlace - p.currentPosition) / p.playbackParameters.speed).toLong()
      else -> return
    }
    if (left > 0) {
      p.volume = if (sleepFades && left < FADE) volume * left / FADE else volume
      return
    }
    val byTime = sleepAt > 0
    sleepAt = 0; sleepAtPlace = -1
    p.pause()
    // what was heard while falling asleep is heard again; the end of a chapter stays the end of it
    if (sleepFades && byTime) p.seekTo(maxOf(0, p.currentPosition - BACK))
    p.volume = volume
    writePlace(p.currentPosition)
  }

  override fun onCreate() {
    super.onCreate()
    val player = ExoPlayer.Builder(this)
      .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(), true)
      .setHandleAudioBecomingNoisy(true)
      .setWakeMode(C.WAKE_MODE_LOCAL)
      .setSeekBackIncrementMs(15_000)
      .setSeekForwardIncrementMs(15_000)
      .build()
    player.addListener(object : Player.Listener {
      override fun onIsPlayingChanged(isPlaying: Boolean) { if (!isPlaying && player.currentMediaItem != null) writePlace(player.currentPosition) }
    })
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    session = MediaSession.Builder(this, player).setSessionActivity(open).setCallback(object : MediaSession.Callback {
      // items of our own page come with their file; without this they would arrive empty
      override fun onAddMediaItems(s: MediaSession, c: MediaSession.ControllerInfo, items: MutableList<MediaItem>) =
        com.google.common.util.concurrent.Futures.immediateFuture(items.map { it.buildUpon().setUri(it.requestMetadata.mediaUri).build() }.toMutableList())
    }).build()
    main.post(tick)
  }

  override fun onGetSession(info: MediaSession.ControllerInfo) = session

  /**
   * Swiped away from the recent apps: it ends. A process that outlives its window comes back with an empty page
   * (tauri#15671), so nothing may keep it alive.
   */
  override fun onTaskRemoved(rootIntent: Intent?) {
    session?.player?.let { if (it.currentMediaItem != null) writePlace(it.currentPosition); it.pause() }
    stopSelf()
    main.postDelayed({ exitProcess(0) }, 300)
  }

  override fun onDestroy() {
    main.removeCallbacksAndMessages(null)
    session?.run { player.release(); release() }
    session = null
    super.onDestroy()
  }
}
