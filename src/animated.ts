// drawImage on an HTMLImageElement normally draws just the default GIF frame.
// Keep only the current frame and the next decode in memory.
export async function animatedPicture(file: File, signal: AbortSignal) {
  if (typeof ImageDecoder === 'undefined' || !/^image\/(webp|gif|png|apng)$/.test(file.type)) return
  const type = file.type === 'image/apng' ? 'image/png' : file.type
  if (!(await ImageDecoder.isTypeSupported(type))) return
  const decoder = new ImageDecoder({ type, data: await file.arrayBuffer(), preferAnimation: true })
  let timer = 0
  const dispose = () => {
    clearTimeout(timer)
    decoder.close()
  }
  if (signal.aborted) {
    dispose()
    return
  }
  signal.addEventListener('abort', dispose, { once: true })
  try {
    await decoder.tracks.ready
    const count = decoder.tracks.selectedTrack?.frameCount ?? 0
    if (count < 2) {
      dispose()
      return
    }
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    async function draw(index: number) {
      const { image } = await decoder.decode({ frameIndex: index })
      try {
        if (signal.aborted) return
        if (canvas.width !== image.displayWidth || canvas.height !== image.displayHeight) {
          canvas.width = image.displayWidth
          canvas.height = image.displayHeight
        }
        ctx.globalCompositeOperation = 'copy'
        ctx.drawImage(image, 0, 0)
        timer = window.setTimeout(
          () => void draw((index + 1) % count).catch(dispose),
          Math.max(16, (image.duration ?? 100000) / 1000),
        )
      } finally {
        image.close()
      }
    }
    await draw(0)
    return canvas
  } catch {
    dispose()
    return
  }
}
