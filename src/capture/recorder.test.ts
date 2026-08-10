import { describe, expect, it } from 'vitest'
import { pickMimeType } from './recorder'

describe('pickMimeType', () => {
  it('prefers mp4, because that is what a phone will open', () => {
    // The point of recording at all is that the clip gets sent to somebody. A
    // webm lands in a message thread as a file that half of phones will not
    // play inline, so mp4 goes first wherever the browser admits to it.
    expect(pickMimeType(() => true)).toMatch(/^video\/mp4/)
  })

  it('falls back through webm rather than giving up', () => {
    // Exact matches: a prefix test would let "video/webm" accept the vp9
    // candidate and the fallback order would go untested.
    const only = (allowed: string) => (t: string) => t === allowed
    expect(pickMimeType(only('video/webm;codecs=vp9,opus'))).toMatch(/vp9/)
    expect(pickMimeType(only('video/webm;codecs=vp8,opus'))).toMatch(/vp8/)
    expect(pickMimeType(only('video/webm'))).toBe('video/webm')
  })

  it('asks for audio in every candidate', () => {
    // The sound is synthesised, so a recording without an audio track loses the
    // half of this toy that people actually come for. A video-only container
    // would silently do exactly that.
    for (const probe of ['video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8']) {
      const chosen = pickMimeType((t) => t.startsWith(probe))
      expect(chosen).toBeTruthy()
      if (chosen !== 'video/webm') {
        expect(chosen).toMatch(/opus|mp4a/)
      }
    }
  })

  it('returns null rather than a broken recorder when nothing is supported', () => {
    expect(pickMimeType(() => false)).toBeNull()
  })
})
