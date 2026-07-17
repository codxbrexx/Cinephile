package app.cinephile.movieboxplayer

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.C
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import expo.modules.kotlin.views.ExpoView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher

class MovieBoxPlayerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val playerView = PlayerView(context)
  private val player = ExoPlayer.Builder(context).build()
  private val onTimeUpdate by EventDispatcher<Map<String, Any>>()
  private val onStatusChange by EventDispatcher<Map<String, Any>>()

  private var lastSeekTime: Double = -1.0
  private var videoUrl: String? = null
  private var headers: Map<String, String>? = null

  private val handler = Handler(Looper.getMainLooper())
  private val progressRunnable = object : Runnable {
    override fun run() {
      if (player.isPlaying) {
        val currentTime = player.currentPosition / 1000.0
        val duration = player.duration / 1000.0
        onTimeUpdate(mapOf("currentTime" to currentTime, "duration" to duration))
      }
      handler.postDelayed(this, 1000)
    }
  }

  init {
    playerView.player = player
    playerView.useController = false
    playerView.subtitleView?.visibility = android.view.View.GONE
    player.trackSelectionParameters = player.trackSelectionParameters
      .buildUpon()
      .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
      .build()
    addView(playerView)

    player.addListener(object : Player.Listener {
      override fun onPlaybackStateChanged(state: Int) {
        val status = when (state) {
          Player.STATE_BUFFERING -> "buffering"
          Player.STATE_READY -> "ready"
          Player.STATE_ENDED -> "ended"
          Player.STATE_IDLE -> "idle"
          else -> "unknown"
        }
        onStatusChange(mapOf("status" to status))
      }

      override fun onPlayerError(error: PlaybackException) {
        Log.e("MovieBoxPlayer", "ExoPlayer Error: ${error.message}", error)
        onStatusChange(mapOf("status" to "error", "error" to (error.message ?: "Playback failed")))
      }
    })

    handler.post(progressRunnable)
  }

  fun setVideoUrl(url: String?) {
    if (url != this.videoUrl) {
      this.videoUrl = url
      applyMediaSource()
    }
  }

  fun setHeaders(headers: Map<String, String>?) {
    if (headers != this.headers) {
      this.headers = headers
      applyMediaSource()
    }
  }

  private fun applyMediaSource() {
    val url = videoUrl
    if (url == null) {
      player.clearMediaItems()
      return
    }

    val builder = MediaItem.Builder().setUri(url)
    if (url.contains("action=hls") || url.contains(".m3u8")) {
      builder.setMimeType(androidx.media3.common.MimeTypes.APPLICATION_M3U8)
    } else if (url.contains("action=mpd") || url.contains(".mpd")) {
      builder.setMimeType(androidx.media3.common.MimeTypes.APPLICATION_MPD)
    }
    val mediaItem = builder.build()
    val httpDataSourceFactory = DefaultHttpDataSource.Factory()
    httpDataSourceFactory.setAllowCrossProtocolRedirects(true)
    httpDataSourceFactory.setConnectTimeoutMs(15000)
    httpDataSourceFactory.setReadTimeoutMs(15000)

    val userAgent = headers?.get("User-Agent") ?: headers?.get("user-agent")
    if (userAgent != null) {
      httpDataSourceFactory.setUserAgent(userAgent)
    }

    val headersMap = mutableMapOf<String, String>()
    headers?.forEach { (key, value) ->
      if (!key.equals("User-Agent", ignoreCase = true)) {
        headersMap[key] = value
      }
    }
    if (headersMap.isNotEmpty()) {
      httpDataSourceFactory.setDefaultRequestProperties(headersMap)
    }

    val mediaSourceFactory = DefaultMediaSourceFactory(context)
      .setDataSourceFactory(httpDataSourceFactory)

    val mediaSource = mediaSourceFactory.createMediaSource(mediaItem)
    player.setMediaSource(mediaSource)
    player.prepare()
  }

  fun setPlayRate(rate: Float) {
    player.playbackParameters = PlayParameters(rate)
  }

  // PlaybackParameters is standard media3 class, but sometimes shorthand PlaybackParameters works. Let's specify exact class to be completely safe.
  private fun PlayParameters(rate: Float): PlaybackParameters {
    return PlaybackParameters(rate)
  }

  fun setIsPlaying(play: Boolean) {
    if (play) player.play() else player.pause()
  }

  fun setSeekTime(time: Double) {
    if (time >= 0 && time != lastSeekTime) {
      lastSeekTime = time
      player.seekTo((time * 1000).toLong())
    }
  }

  fun setSubtitleUrl(url: String?) {
    // Optional subtitle setup
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    super.onLayout(changed, l, t, r, b)
    playerView.layout(0, 0, width, height)
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    handler.removeCallbacks(progressRunnable)
    player.release()
  }
}
