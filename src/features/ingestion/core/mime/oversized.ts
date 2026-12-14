/**
 * An email too big to be read (doc 06 §3.2). The Email Worker does not carry it: it sends only its
 * headers (who, what, when) with this one on top, so the person gets a notice in the Buzón instead
 * of the email bouncing or vanishing. A sender could write the header too, and would only get
 * their own email turned into that notice.
 */
export const OVERSIZED_HEADER = 'x-ybank-oversized'

/** Headers are a few KB, even with several DKIM and ARC signatures. */
const MAX_HEADER_BYTES = 256 * 1024
const CR = 13
const LF = 10

/** Where the header block ends (before its blank line), or -1. Accepts CRLF and bare LF. */
function headerEnd(bytes: Uint8Array): number {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== LF) continue
    if (bytes[i + 1] === LF) return i
    if (bytes[i + 1] === CR && bytes[i + 2] === LF) return i
  }
  return -1
}

/**
 * The marked headers of a raw email, without its body. Reads the stream only until the body
 * starts: the Worker has 10 ms of CPU and the rest may be many MB.
 */
export async function markedHeaders(raw: ReadableStream<Uint8Array>, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = raw.getReader()
  let head = new Uint8Array(0)
  let end = -1
  while (end < 0 && head.length < MAX_HEADER_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    const joined = new Uint8Array(head.length + value.length)
    joined.set(head)
    joined.set(value, head.length)
    head = joined
    end = headerEnd(head)
  }
  await reader.cancel().catch(() => undefined)
  // No blank line found: keep the complete lines, never half a header.
  if (end < 0) end = head.lastIndexOf(LF)
  if (head[end - 1] === CR) end -= 1
  const mark = new TextEncoder().encode(`${OVERSIZED_HEADER}: ${size}\r\n`)
  const tail = new TextEncoder().encode('\r\n\r\n')
  const headers = head.subarray(0, Math.max(0, end))
  const out = new Uint8Array(mark.length + headers.length + tail.length)
  out.set(mark)
  out.set(headers, mark.length)
  out.set(tail, mark.length + headers.length)
  return out
}
