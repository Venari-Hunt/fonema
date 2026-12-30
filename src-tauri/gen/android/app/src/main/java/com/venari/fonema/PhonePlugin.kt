package com.venari.fonema

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.SystemClock
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import kotlin.concurrent.thread
import kotlin.math.abs

@InvokeArg class LoadArgs { lateinit var path: String; var title = ""; var author = ""; var cover = ""; var position = 0.0; var speed = 1f; var volume = 1f; var placeFile = ""; var after = 0L }
@InvokeArg class SeekArgs { var to = 0.0 }
@InvokeArg class RateArgs { var rate = 1f }
@InvokeArg class VolumeArgs { var volume = 1f }
@InvokeArg class OnArgs { var on = false }
@InvokeArg class BarsArgs { var light = false; var color = "#000000" }
@InvokeArg class BrowseArgs { lateinit var url: String }
@InvokeArg class LookArgs { var byHand = false; var from = "" }
/** Times in seconds; -1 = not that way. */
@InvokeArg class SleepArgs { var after = -1.0; var place = -1.0; var fade = true }

/** What the page asks of the phone (src/shared/phone.ts): the player, the folder's permission, the screen. */
@TauriPlugin
class PhonePlugin(private val activity: Activity) : Plugin(activity) {
  private var player: MediaController? = null
  private val waiting = mutableListOf<(MediaController) -> Unit>()

  /** Runs with the player, on the main thread, once it is there. */
  private fun withPlayer(f: (MediaController) -> Unit) = activity.runOnUiThread {
    player?.let { f(it); return@runOnUiThread }
    waiting.add(f)
    if (waiting.size > 1) return@runOnUiThread
    val made = MediaController.Builder(activity, SessionToken(activity, ComponentName(activity, PlaybackService::class.java))).buildAsync()
    made.addListener({
      val p = made.get()
      player = p
      p.addListener(listener)
      PlaybackService.heard = { trigger("state", state(p).put("heard", true) as JSObject) }
      waiting.toList().forEach { it(p) }
      waiting.clear()
    }, ContextCompat.getMainExecutor(activity))
  }

  private val listener = object : Player.Listener {
    override fun onEvents(p: Player, e: Player.Events) {
      if (e.containsAny(Player.EVENT_IS_PLAYING_CHANGED, Player.EVENT_PLAY_WHEN_READY_CHANGED, Player.EVENT_PLAYBACK_STATE_CHANGED, Player.EVENT_POSITION_DISCONTINUITY, Player.EVENT_PLAYBACK_PARAMETERS_CHANGED)) tell(p, e.contains(Player.EVENT_POSITION_DISCONTINUITY))
    }
    override fun onPlayerError(e: PlaybackException) { trigger("state", state(player ?: return).put("error", e.errorCodeName)) }
  }

  /** The controller's answer to a jump comes before the player has made it; once both play the same stretch, the player knows better. */
  private fun place(p: Player): Long {
    val own = PlaybackService.itself ?: return p.currentPosition
    val same = p.isPlaying && own.isPlaying && own.currentMediaItem?.mediaId == p.currentMediaItem?.mediaId && abs(own.currentPosition - p.currentPosition) < 1000
    return if (same) own.currentPosition else p.currentPosition
  }

  /** `at`: when the place was read, for the page to count from there and not from when it hears of it. */
  private fun state(p: Player) = JSObject()
    .put("position", place(p) / 1000.0)
    .put("at", System.currentTimeMillis())
    .put("duration", if (p.duration > 0) p.duration / 1000.0 else 0.0)
    .put("playing", p.playWhenReady && p.playbackState != Player.STATE_ENDED && p.playbackState != Player.STATE_IDLE)
    .put("moving", p.isPlaying)
    .put("ready", p.playbackState == Player.STATE_READY || p.playbackState == Player.STATE_ENDED)
    .put("ended", p.playbackState == Player.STATE_ENDED)
    .put("speed", p.playbackParameters.speed.toDouble())
    .put("sleeping", PlaybackService.sleepAt > 0 || PlaybackService.sleepAtPlace >= 0)

  private fun tell(p: Player, jumped: Boolean) = trigger("state", state(p).put("jumped", jumped) as JSObject)

  @Command
  fun load(invoke: Invoke) {
    val a = invoke.parseArgs(LoadArgs::class.java)
    withPlayer { p ->
      PlaybackService.placeFile = ""; PlaybackService.book = ""
      p.stop()
      val about = MediaMetadata.Builder().setTitle(a.title).setArtist(a.author)
      if (a.cover.isNotEmpty()) about.setArtworkUri(Uri.fromFile(File(a.cover)))
      val uri = Uri.fromFile(File(a.path))
      p.setMediaItem(
        MediaItem.Builder().setMediaId(a.path).setUri(uri).setRequestMetadata(MediaItem.RequestMetadata.Builder().setMediaUri(uri).build()).setMediaMetadata(about.build()).build(),
        (a.position * 1000).toLong(),
      )
      p.setPlaybackSpeed(a.speed)
      PlaybackService.volume = a.volume
      p.volume = a.volume
      p.playWhenReady = false
      p.prepare()
      PlaybackService.after = a.after
      PlaybackService.book = a.path
      PlaybackService.placeFile = a.placeFile
      invoke.resolve(state(p))
    }
  }

  @Command fun play(invoke: Invoke) = withPlayer { p -> if (p.playbackState == Player.STATE_IDLE) p.prepare(); p.play(); invoke.resolve(state(p)) }
  @Command fun pause(invoke: Invoke) = withPlayer { p -> p.pause(); invoke.resolve(state(p)) }
  @Command fun state(invoke: Invoke) = withPlayer { p -> invoke.resolve(state(p)) }

  @Command
  fun seek(invoke: Invoke) {
    val a = invoke.parseArgs(SeekArgs::class.java)
    withPlayer { p -> p.seekTo((a.to * 1000).toLong()); invoke.resolve(state(p)) }
  }

  @Command
  fun speed(invoke: Invoke) {
    val a = invoke.parseArgs(RateArgs::class.java)
    withPlayer { p -> p.setPlaybackSpeed(a.rate); invoke.resolve(state(p)) }
  }

  @Command
  fun volume(invoke: Invoke) {
    val a = invoke.parseArgs(VolumeArgs::class.java)
    withPlayer { p -> PlaybackService.volume = a.volume; p.volume = a.volume; invoke.resolve() }
  }

  /** Closes the book: the notification goes, and nothing writes its place any more. */
  @Command
  fun close(invoke: Invoke) = withPlayer { p ->
    if (p.currentMediaItem?.mediaId == PlaybackService.book) PlaybackService.writePlace(p.currentPosition)
    PlaybackService.placeFile = ""; PlaybackService.book = ""
    PlaybackService.sleepAt = 0; PlaybackService.sleepAtPlace = -1
    p.stop(); p.clearMediaItems()
    invoke.resolve()
  }

  @Command
  fun sleep(invoke: Invoke) {
    val a = invoke.parseArgs(SleepArgs::class.java)
    PlaybackService.sleepFades = a.fade
    PlaybackService.sleepAt = if (a.after >= 0) SystemClock.elapsedRealtime() + (a.after * 1000).toLong() else 0
    PlaybackService.sleepAtPlace = if (a.place >= 0) (a.place * 1000).toLong() else -1
    withPlayer { p -> if (a.after < 0 && a.place < 0) p.volume = PlaybackService.volume; invoke.resolve() }
  }

  @Command
  fun keepScreen(invoke: Invoke) {
    val a = invoke.parseArgs(OnArgs::class.java)
    activity.runOnUiThread {
      if (a.on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      invoke.resolve()
    }
  }

  /** The bars at the top and bottom take the page's color, with dark signs on a light page. */
  @Command
  fun bars(invoke: Invoke) {
    val a = invoke.parseArgs(BarsArgs::class.java)
    activity.runOnUiThread {
      WindowCompat.getInsetsController(activity.window, activity.window.decorView).run { isAppearanceLightStatusBars = a.light; isAppearanceLightNavigationBars = a.light }
      try { frame().setBackgroundColor(Color.parseColor(a.color)) } catch (_: IllegalArgumentException) {}
      invoke.resolve()
    }
  }

  /** On: the screen turns by the phone's own sensor, also with Android's auto-rotate off. Off: as Android has it. */
  @Command
  fun turn(invoke: Invoke) {
    val a = invoke.parseArgs(OnArgs::class.java)
    activity.runOnUiThread {
      activity.requestedOrientation = if (a.on) ActivityInfo.SCREEN_ORIENTATION_SENSOR else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
      invoke.resolve()
    }
  }

  /** The bar at the top (clock, notifications) goes while only the text is on screen; a swipe from the edge shows it for a moment. */
  @Command
  fun hush(invoke: Invoke) {
    val a = invoke.parseArgs(OnArgs::class.java)
    activity.runOnUiThread {
      WindowCompat.getInsetsController(activity.window, activity.window.decorView).run {
        systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (a.on) hide(WindowInsetsCompat.Type.statusBars()) else show(WindowInsetsCompat.Type.statusBars())
      }
      invoke.resolve()
    }
  }

  /** Back on the library: Fonema goes behind the other apps, as it is, and playing goes on. */
  @Command
  fun leave(invoke: Invoke) = activity.runOnUiThread { activity.moveTaskToBack(true); invoke.resolve() }

  private fun frame(): View = activity.findViewById(android.R.id.content)

  private fun mayRead() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager()
    else ContextCompat.checkSelfPermission(activity, android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

  @Command fun files(invoke: Invoke) = invoke.resolve(JSObject().put("ok", mayRead()))

  /** Android shows a switch of its own for this; the page looks again when it comes back (the "back" event). */
  @Command
  fun askFiles(invoke: Invoke) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val own = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${activity.packageName}"))
      try { activity.startActivity(own) } catch (_: Exception) { activity.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)) }
    } else {
      ActivityCompat.requestPermissions(activity, arrayOf(android.Manifest.permission.READ_EXTERNAL_STORAGE, android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 1)
    }
    invoke.resolve()
  }

  /** Opens a web page in the browser: https only, as open_link in log.rs. */
  @Command
  fun browse(invoke: Invoke) {
    val url = Uri.parse(invoke.parseArgs(BrowseArgs::class.java).url)
    if (url.scheme != "https") { invoke.reject("That isn’t a web link."); return }
    try { activity.startActivity(Intent(Intent.ACTION_VIEW, url)); invoke.resolve() } catch (_: Exception) { invoke.reject("Couldn’t open your browser.") }
  }

  // ---- new versions (Updates.kt)

  private fun apart(invoke: Invoke, f: () -> Unit) = thread {
    try { f() } catch (e: Exception) { invoke.reject(if (e is Said) e.message else "Android didn’t install the new version.") }
  }

  /** By itself it looks only where downloading costs nothing. `from`: see Updates.trial. */
  @Command
  fun updateLook(invoke: Invoke) {
    val a = invoke.parseArgs(LookArgs::class.java)
    apart(invoke) {
      if (!a.byHand && Updates.metered(activity)) { invoke.resolve(JSObject().put("later", true)); return@apart }
      val v = Updates.look(a.from)
      Updates.found = v
      invoke.resolve(JSObject().put("version", v?.version ?: "").put("alone", Updates.alone(activity)))
    }
  }

  @Command
  fun updateGet(invoke: Invoke) { apart(invoke) { Updates.found?.let { Updates.get(activity, it) }; invoke.resolve() } }

  /** Only answers when it goes wrong: otherwise the app is closed by it. */
  @Command
  fun updatePut(invoke: Invoke) {
    Updates.page = { ask, error ->
      if (ask != null) activity.runOnUiThread { activity.startActivity(ask) } else { Updates.page = null; invoke.reject(error) }
    }
    apart(invoke) { Updates.put(activity, Updates.found ?: throw Said("Android didn’t install the new version.")) }
  }

  @Command fun updateMay(invoke: Invoke) = invoke.resolve(JSObject().put("ok", Updates.allowed(activity)))

  /** Android's own switch for it; the page looks again when it comes back (the "back" event). */
  @Command
  fun updateAsk(invoke: Invoke) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
    invoke.resolve()
  }

  @Command
  fun updateAlone(invoke: Invoke) { Updates.byItself(activity, invoke.parseArgs(OnArgs::class.java).on); invoke.resolve() }

  override fun load(webView: WebView) {
    // the page follows its own text size (Reading look), not the phone's twice over
    webView.settings.textZoom = 100
    webView.overScrollMode = View.OVER_SCROLL_NEVER
    // the page starts under the phone's own bars and camera, and ends over the keyboard: older WebViews don't tell a page about them
    activity.runOnUiThread {
      ViewCompat.setOnApplyWindowInsetsListener(frame()) { v, all ->
        // a hidden bar keeps its room (hush), or the text would jump each time it comes and goes
        val bars = all.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val i = Insets.max(bars, all.getInsets(WindowInsetsCompat.Type.ime()))
        v.setPadding(i.left, i.top, i.right, i.bottom)
        WindowInsetsCompat.CONSUMED
      }
      ViewCompat.requestApplyInsets(frame())
    }
  }

  override fun onResume(activity: AppCompatActivity) {
    trigger("back", JSObject().put("files", mayRead()))
    player?.let { tell(it, true) }
  }

  override fun onDestroy(activity: AppCompatActivity) {
    PlaybackService.heard = {}
    player?.release()
    player = null
  }
}
