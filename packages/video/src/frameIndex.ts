import { readMp4VideoInfo, type Mp4VideoInfo } from './mp4';

/** Read only the MP4 index and box headers, including when the movie data comes first. */
export async function loadFrameIndex(
  url: string,
  signal: AbortSignal,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Pick<Mp4VideoInfo, 'frameTimesMs' | 'fps'>> {
  const head = await request(url, { method: 'HEAD', signal });
  const size = Number(head.headers.get('Content-Length'));
  if (!head.ok || !Number.isSafeInteger(size) || size <= 0) throw new Error('Unknown video size');
  return readMp4VideoInfo(async (start, length) => {
    const response = await request(url, {
      headers: { Range: `bytes=${start}-${start + length - 1}` },
      signal,
    });
    if (response.status !== 206) {
      await response.body?.cancel();
      throw new Error('Video range unavailable');
    }
    return new Uint8Array(await response.arrayBuffer());
  }, size);
}

/** The image containing the playhead, then one step on the presentation timeline. */
export function stepTimeMs(times: readonly number[], timeMs: number, dir: 1 | -1): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((times[mid] ?? 0) <= timeMs + 0.001) lo = mid + 1;
    else hi = mid;
  }
  const index = Math.min(times.length - 1, Math.max(0, lo - 1 + dir));
  // Just inside the frame: a UTC clock round-trip and the decoder's time base can both
  // round a fractional timestamp down to the preceding image. Leave frame zero exact.
  return index > 0 ? (times[index] ?? 0) + 0.1 : 0;
}
