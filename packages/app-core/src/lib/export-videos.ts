import { EXPORT_IMAGE_SETTLE_TIMEOUT_MS } from './export-images'

/**
 * Give every video in a rendered note a picture before the export prints.
 *
 * Chromium loads the first frame of a video below the window's visible area
 * and reports it ready, but hands the page nothing to paint until the video is
 * scrolled to or moved. The export never scrolls, so such a video printed as a
 * black box. Waiting longer does not help; a seek does, and one to the start
 * still shows the first frame. One that cannot be read ends its wait with an
 * error, and the cap covers a source that never answers.
 */
export function settleExportVideos(
  root: ParentNode,
  timeoutMs = EXPORT_IMAGE_SETTLE_TIMEOUT_MS
): Promise<void> {
  const videos = Array.from(root.querySelectorAll<HTMLVideoElement>('video')).filter(
    (video) => !video.error
  )
  if (!videos.length) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    void Promise.all(videos.map(showFirstFrame)).then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

function showFirstFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise<void>((resolve) => {
    const seek = (): void => {
      video.addEventListener('seeked', () => resolve(), { once: true })
      // Not 0: a video already at 0 may not deliver a new frame.
      video.currentTime = 0.001
    }
    video.addEventListener('error', () => resolve(), { once: true })
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) seek()
    else {
      video.preload = 'auto'
      video.addEventListener('loadeddata', seek, { once: true })
    }
  })
}
