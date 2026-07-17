package app.cinephile.movieboxplayer

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class MovieBoxPlayerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MovieBoxPlayer")

    View(MovieBoxPlayerView::class) {
      Prop("videoUrl") { view: MovieBoxPlayerView, url: String? ->
        view.setVideoUrl(url)
      }
      Prop("headers") { view: MovieBoxPlayerView, headers: Map<String, String>? ->
        view.setHeaders(headers)
      }
      Prop("playRate") { view: MovieBoxPlayerView, rate: Double? ->
        view.setPlayRate(rate?.toFloat() ?: 1.0f)
      }
      Prop("isPlaying") { view: MovieBoxPlayerView, play: Boolean? ->
        view.setIsPlaying(play ?: false)
      }
      Prop("seekTime") { view: MovieBoxPlayerView, time: Double? ->
        view.setSeekTime(time ?: -1.0)
      }
      Events("onTimeUpdate", "onStatusChange")
    }
  }
}
