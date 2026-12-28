package com.venari.fonema

import android.app.ActivityManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.view.KeyEvent
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.session.CommandButton
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import java.io.File
import org.json.JSONObject

/**
 * Plays the book, also with the screen off (docs/phone.md). The page's own timers sleep then, so what must not stop is done
 * here: writing down the place, and the sleep timer.
 */
class PlaybackService : MediaSessionService() {
  companion object {
    /** Where the place in the open book is written; empty = no book. */
    @Volatile var placeFile = ""
    /** Its mediaId: the player may still be on the book before it when that one's last pause is told. */
    @Volatile var book = ""
    /** SystemClock.elapsedRealtime() the sleep timer ends at, 0 = none; and the place in the book it ends at, or -1. */
    @Volatile var sleepAt = 0L
    @Volatile var sleepAtPlace = -1L
    @Volatile var sleepFades = true
    /** The volume the reader set: a fade goes down from it and back to it. */
    @Volatile var volume = 1f
    /** The first place written has to be later than this: another device's clock may run ahead (src-tauri/src/place.rs). */
    @Volatile var after = 0L
    // the same as on the PC (src/shared/sleep.ts)
    private const val FADE = 30_000L
    private const val BACK = 30_000L
    // each writing is one more file for Syncthing to send; a pause writes at once
    private const val WRITE = 30_000L
    /** What moves far in one touch. Without the first, Android draws its progress bar as a picture. */
    private val LEAPS = intArrayOf(
      Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, Player.COMMAND_SEEK_TO_DEFAULT_POSITION, Player.COMMAND_SEEK_TO_MEDIA_ITEM,
      Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM, Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
    )

    /** The voice goes on right now. */
    @Volatile var playing = false

    /** The player itself: what the page's controller says of the place is a copy of it, a little behind or ahead. */
    val itself: Player? get() = running?.session?.player
    /** The first sound of a start or a jump is out: from here the place is exact. */
    var heard: () -> Unit = {}

    @Volatile private var running: PlaybackService? = null

    /** The window is about to go, and the process may go with it: the place is written now. */
    fun windowGoes() { running?.apply { session?.player?.let { note(it) } } }

    /**
     * The window was closed for good and no other is open: everything ends here.
     *
     * Not with exit(): that takes apart what the drawing and sound threads still use, Android sees one of them crash and also
     * closes a window opened meanwhile. Tauri ends the process that way, so this has to come before it.
     */
    fun end() {
      // stopped first, or Android starts it again for a player that is gone
      running?.apply { session?.player?.pause(); stopSelf() }
      Process.killProcess(Process.myPid())
    }

    fun otherWindow(of: Context) = of.getSystemService(ActivityManager::class.java).appTasks.isNotEmpty()

    /** One writer per file, so a folder kept in step with the PC never has two versions of it (src-tauri/src/place.rs). */
    fun writePlace(ms: Long) {
      val path = placeFile
      if (path.isEmpty()) return
      try {
        val tmp = File("$path.tmp")
        tmp.writeText(JSONObject().put("position", ms / 1000.0).put("at", maxOf(after, System.currentTimeMillis())).toString())
        tmp.renameTo(File(path))
      } catch (_: Exception) {
        // the folder can be gone (a card taken out): the page still has the place
      }
    }
  }

  /** The lock screen's two buttons beside Play. */
  private fun steps() = listOf(
    CommandButton.Builder(CommandButton.ICON_SKIP_BACK_15).setPlayerCommand(Player.COMMAND_SEEK_BACK).setDisplayName("-15 s").build(),
    CommandButton.Builder(CommandButton.ICON_SKIP_FORWARD_15).setPlayerCommand(Player.COMMAND_SEEK_FORWARD).setDisplayName("+15 s").build(),
  )

  private var session: MediaSession? = null
  private val main = Handler(Looper.getMainLooper())
  private var written = 0L

  private val tick = object : Runnable {
    override fun run() {
      val p = session?.player ?: return
      val now = SystemClock.elapsedRealtime()
      if (p.isPlaying && now - written > WRITE) { written = now; note(p) }
      sleep(p, now)
      main.postDelayed(this, 250)
    }
  }

  private fun note(p: Player) { if (p.currentMediaItem?.mediaId == book) writePlace(p.currentPosition) }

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
    // it ran out during a pause: there is nothing to stop, and the place stays
    if (!p.playWhenReady) { p.volume = volume; return }
    // the pause and the way back each write the place (the listener below)
    p.pause()
    // what was heard while falling asleep is heard again; the end of a chapter stays the end of it
    if (sleepFades && byTime) p.seekTo(maxOf(0, p.currentPosition - BACK))
    p.volume = volume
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
      override fun onIsPlayingChanged(isPlaying: Boolean) { playing = isPlaying; if (!isPlaying) note(player) }
      // moved from the lock screen during a pause: the page sleeps and can't write it
      override fun onPositionDiscontinuity(from: Player.PositionInfo, to: Player.PositionInfo, reason: Int) {
        if (reason == Player.DISCONTINUITY_REASON_SEEK && !player.isPlaying) note(player)
      }
    })
    player.addAnalyticsListener(object : AnalyticsListener {
      override fun onAudioPositionAdvancing(eventTime: AnalyticsListener.EventTime, playoutStartSystemTimeMs: Long) = heard()
    })
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    session = MediaSession.Builder(this, player).setSessionActivity(open).setMediaButtonPreferences(steps()).setCallback(object : MediaSession.Callback {
      // items of our own page come with their file; without this they would arrive empty
      override fun onAddMediaItems(s: MediaSession, c: MediaSession.ControllerInfo, items: MutableList<MediaItem>) =
        com.google.common.util.concurrent.Futures.immediateFuture(items.map { it.buildUpon().setUri(it.requestMetadata.mediaUri).build() }.toMutableList())

      override fun onConnect(s: MediaSession, c: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
        // our page may go anywhere; the lock screen, a watch or a car only play, pause and take steps of 15 s
        if (c.packageName == packageName && !s.isMediaNotificationController(c)) return super.onConnect(s, c)
        val may = MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS.buildUpon().removeAll(*LEAPS).build()
        return MediaSession.ConnectionResult.AcceptedResultBuilder(s).setAvailablePlayerCommands(may).build()
      }

      // "previous" on earphones meant the start of the book
      override fun onMediaButtonEvent(s: MediaSession, c: MediaSession.ControllerInfo, intent: Intent): Boolean {
        @Suppress("DEPRECATION") val key = intent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT) ?: return false
        val step: () -> Unit = when (key.keyCode) {
          KeyEvent.KEYCODE_MEDIA_PREVIOUS, KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD -> player::seekBack
          KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD -> player::seekForward
          else -> return false
        }
        if (key.action == KeyEvent.ACTION_DOWN && key.repeatCount == 0) step()
        return true
      }
    }).build()
    running = this
    main.post(tick)
  }

  override fun onGetSession(info: MediaSession.ControllerInfo) = session

  /**
   * Swiped away from the recent apps: it ends. A process that outlives its window comes back with an empty page
   * (tauri#15671), so nothing may keep it alive.
   *
   * Often the process is gone before this is heard. Android then starts the player again by itself, a second or two later, only
   * to tell it: by then the app may be open again, and that window must stay.
   */
  override fun onTaskRemoved(rootIntent: Intent?) {
    if (otherWindow(this)) return
    session?.player?.let { note(it); it.pause() }
    stopSelf()
    // started for this alone: no window was ever here to leave an empty page, and one may be about to open
    if (!MainActivity.opened) return
    // not `main`: onDestroy empties it, and that comes first
    Handler(Looper.getMainLooper()).postDelayed({ end() }, 300)
  }

  override fun onDestroy() {
    running = null
    playing = false
    main.removeCallbacksAndMessages(null)
    session?.run { player.release(); release() }
    session = null
    super.onDestroy()
  }
}
