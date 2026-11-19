/**
 * Everything the output sends and reads while the servos are live, written
 * to a file in the app's settings folder, one per time they go live. When a
 * figure does something it should not, the log says whether it was told to.
 *
 * Lines are gathered and sent to the main process a few times a second.
 * Only the desktop app writes them; in the browser there is nowhere to.
 */

const FLUSH_MS = 250

let buffer: string[] = []
let timer: ReturnType<typeof setInterval> | null = null

function flush(): void {
  if (!buffer.length) return
  window.showtape?.logs.append(buffer.join('\n') + '\n')
  buffer = []
}

export const liveLog = {
  begin(header: string): void {
    if (!window.showtape) return
    liveLog.end()
    window.showtape.logs.begin(header)
    timer = setInterval(flush, FLUSH_MS)
  },

  add(line: string): void {
    if (timer) buffer.push(line)
  },

  end(): void {
    flush()
    if (timer) clearInterval(timer)
    timer = null
  },
}
