package com.venari.fonema

import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.ConnectivityManager
import android.os.Build
import android.util.Log
import androidx.core.content.IntentCompat
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread
import org.json.JSONObject

/** What the page may show as it is (src/text/rust.ts has it in Portuguese). */
class Said(message: String) : Exception(message)

/**
 * New versions of the app come from the same GitHub releases as the PC's (docs/updates.md). Android itself refuses one that isn't
 * signed with the key of the version already here, so the check here is only for a broken download.
 */
object Updates {
  private const val LATEST = "https://github.com/Venari-Hunt/fonema/releases/latest/download/phone.json"
  private const val JOB = 1
  private const val HOUR = 3_600_000L
  /** A version waiting longer than this isn't getting in by itself, whatever the reason: the page offers it instead. */
  private const val STUCK = 72 * HOUR

  class New(val version: String, val url: String, val sha256: String)

  /** The one the page was told of. */
  @Volatile var found: New? = null
  /** How the page hears of an install it asked for: Android's own question to show, or what went wrong. */
  @Volatile var page: ((ask: Intent?, error: String) -> Unit)? = null
  /** Another list of versions, for the emulator check (scripts/phone.mjs); a debug build looks nowhere else. */
  @Volatile private var trial = ""

  /** Android's "install unknown apps" switch for Fonema. */
  fun allowed(c: Context) = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || c.packageManager.canRequestPackageInstalls()

  /** Since Android 12 an app may update itself without a question. */
  private fun silent(c: Context) = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && allowed(c)

  /** Whether the next night will do it (UpdateJob). */
  fun alone(c: Context) = silent(c) && System.currentTimeMillis() - c.packageManager.getPackageInfo(c.packageName, 0).lastUpdateTime < STUCK

  /** Paid by the megabyte, or no network at all. */
  fun metered(c: Context) = c.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered

  private fun newer(a: String, b: String): Boolean {
    val (x, y) = listOf(a, b).map { v -> v.split('.').map { it.toIntOrNull() ?: 0 } }
    for (i in 0 until maxOf(x.size, y.size)) { val d = x.getOrElse(i) { 0 } - y.getOrElse(i) { 0 }; if (d != 0) return d > 0 }
    return false
  }

  private fun reach(url: String) = (URL(url).openConnection() as HttpURLConnection).apply { connectTimeout = 20_000; readTimeout = 30_000 }

  /** The version to update to, or null when this is the newest. */
  fun look(from: String = ""): New? {
    if (BuildConfig.DEBUG && from.isNotEmpty()) trial = from
    if (BuildConfig.DEBUG && trial.isEmpty()) return null
    try {
      val http = reach(if (BuildConfig.DEBUG) trial else LATEST)
      // the PC's part of a release is out some minutes before the phone's
      if (http.responseCode == 404) return null
      if (http.responseCode != 200) throw IOException("${http.responseCode}")
      val json = JSONObject(http.inputStream.use { it.readBytes().decodeToString() })
      val version = json.getString("version")
      val files = json.getJSONObject("files")
      val file = Build.SUPPORTED_ABIS.firstNotNullOfOrNull { files.optJSONObject(it) } ?: return null
      return if (newer(version, BuildConfig.VERSION_NAME)) New(version, file.getString("url"), file.getString("sha256")) else null
    } catch (e: Exception) {
      // Android prints nothing of an unknown host by itself
      Log.w("Fonema", "looking for a new version: $e", e)
      throw Said("Couldn’t look for a new version. Check the internet connection.")
    }
  }

  private fun hash(f: File): String {
    val sum = MessageDigest.getInstance("SHA-256")
    f.inputStream().use { from -> val part = ByteArray(1 shl 16); while (true) { val n = from.read(part); if (n < 0) break; sum.update(part, 0, n) } }
    return sum.digest().joinToString("") { "%02x".format(it) }
  }

  /** Its file, downloaded once. The page and the job can want it at the same time. */
  @Synchronized
  fun get(c: Context, v: New): File {
    val dir = File(c.cacheDir, "update").apply { mkdirs() }
    val file = File(dir, "${v.version}.apk")
    val part = File(dir, "part")
    if (file.exists() && hash(file) == v.sha256) return file
    dir.listFiles()?.forEach { it.delete() }
    try {
      reach(v.url).inputStream.use { from -> part.outputStream().use { from.copyTo(it) } }
    } catch (e: Exception) {
      Log.w("Fonema", "downloading ${v.version}: $e", e)
      throw Said("Couldn’t download the new version. Check the internet connection.")
    }
    if (hash(part) != v.sha256 || !part.renameTo(file)) throw Said("The download was damaged. Try again.")
    return file
  }

  /** Hands it to Android, which closes the app and puts the new one in its place. UpdateTold hears how it went. */
  fun put(c: Context, v: New) {
    val file = get(c, v)
    val installer = c.packageManager.packageInstaller
    installer.mySessions.forEach { drop(c, it.sessionId) }
    val how = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    how.setAppPackageName(c.packageName)
    how.setSize(file.length())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) how.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    val id = installer.createSession(how)
    installer.openSession(id).use { s ->
      s.openWrite("fonema", 0, file.length()).use { to -> file.inputStream().use { it.copyTo(to) }; s.fsync(to) }
      // Android writes its answer into it, so it has to be changeable
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
      s.commit(PendingIntent.getBroadcast(c, id, Intent(c, UpdateTold::class.java), flags).intentSender)
    }
  }

  fun drop(c: Context, session: Int) { try { c.packageManager.packageInstaller.abandonSession(session) } catch (_: Exception) { /* it is over already */ } }

  /** Update by itself: Android runs UpdateJob some times a day, only while nobody uses the phone and on a network that costs nothing. */
  fun byItself(c: Context, on: Boolean) {
    val jobs = c.getSystemService(JobScheduler::class.java)
    if (!on) { jobs.cancel(JOB); return }
    // asked for again at each start: a new one would begin its wait anew
    if (jobs.getPendingJob(JOB) != null) return
    jobs.schedule(
      JobInfo.Builder(JOB, ComponentName(c, UpdateJob::class.java))
        .setPeriodic(6 * HOUR).setRequiresDeviceIdle(true).setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED).build(),
    )
  }

  /** Looks, downloads and installs, without a question or not at all. */
  fun quietly(c: Context, busy: () -> Boolean) {
    // the only trace of a night that brought nothing
    fun not(why: String) { Log.i("Fonema", "no update by itself: $why") }
    if (!silent(c)) return not("Android would ask")
    if (busy()) return not("in use")
    val v = look() ?: return not("nothing newer than ${BuildConfig.VERSION_NAME}")
    get(c, v)
    if (busy()) not("in use, ${v.version} waits") else put(c, v)
  }
}

/** What Android says of an install. A good one needs no word: this process ended with it. */
class UpdateTold : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    val status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    val page = Updates.page
    Log.i("Fonema", "update: $status ${i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""}")
    when (status) {
      PackageInstaller.STATUS_SUCCESS -> {}
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val ask = IntentCompat.getParcelableExtra(i, Intent.EXTRA_INTENT, Intent::class.java)
        // nobody is looking: the page offers it another time
        if (page == null || ask == null) Updates.drop(c, i.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, 0)) else page(ask, "")
      }
      else -> page?.invoke(null, when (status) {
        PackageInstaller.STATUS_FAILURE_ABORTED -> "cancelled"
        PackageInstaller.STATUS_FAILURE_STORAGE -> "The phone has no room for the new version."
        PackageInstaller.STATUS_FAILURE_BLOCKED -> "Android blocked the new version."
        else -> "Android didn’t install the new version."
      })
    }
  }
}

/** Updates while the phone rests (Updates.byItself). */
class UpdateJob : JobService() {
  override fun onStartJob(job: JobParameters): Boolean {
    thread {
      try { Updates.quietly(this) { PlaybackService.playing || MainActivity.shown } } catch (e: Exception) { Log.w("Fonema", "updating by itself", e) }
      jobFinished(job, false)
    }
    return true
  }

  /** The phone is in use again: what is downloaded waits for the next time. */
  override fun onStopJob(job: JobParameters) = false
}
