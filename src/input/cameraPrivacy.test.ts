/**
 * The camera promise, and the affordances that have to back it.
 *
 * `index.html` makes an explicit, load-bearing claim about the webcam, and
 * `NEXT.md` called the absence of any runtime backing for it "the most
 * reputationally sensitive gap in the build": no camera-on indicator, no stop
 * control, and no documented way back to the mouse — `F` swaps which input
 * drives the object and leaves the stream running. Once started, the webcam ran
 * until the tab was closed.
 *
 * TEXT GATES, and that is a deliberate second choice rather than laziness.
 * `main.ts` builds a WebGL scene at module load, so vitest cannot import it and
 * no test in this repo can reach `stopCamera` by calling it; `index.html`'s CSS
 * is already gated this way in `handSkeleton.test.ts`, for the same reason and
 * after the same lesson — the room drew no hand for its whole life because of
 * one CSS rule that every green test was blind to. What these assert is that
 * the promise and the way out of it cannot drift apart silently.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const HTML = readFileSync('index.html', 'utf8')
const MAIN = readFileSync('src/main.ts', 'utf8')

describe('the camera can be turned off, and says when it is on', () => {
  it('ships an indicator and a stop control, hidden until the camera runs', () => {
    expect(HTML).toMatch(/id="camera-status"/)
    expect(HTML).toMatch(/id="stop-camera"/)
    // Hidden by default. An indicator that is always on screen is not an
    // indicator; it would say "camera on" over a session that never started one.
    const tag = HTML.slice(HTML.indexOf('id="camera-status"'))
    expect(tag.slice(0, tag.indexOf('>')).replace(/\s+/g, ' ')).toMatch(/hidden/)
    // And it must not live inside the debug HUD, which the app empties and
    // rewrites every frame. The HUD is its own empty element; the status chip is
    // a sibling of it.
    expect(HTML).toMatch(/<div id="hud"><\/div>/)
  })

  it('keeps the promise and the affordance in the same paragraph', () => {
    // The privacy text is where the claim is made. If somebody removes the
    // control, this fails rather than leaving the page promising a button that
    // is not there.
    const privacy = HTML.slice(HTML.indexOf('class="privacy"'))
    expect(privacy).toMatch(/Turn camera off/)
  })

  it('stops the tracker, the stream and the grips, in that order', () => {
    // Each of these is a separate way to leave the camera half-off, and the
    // last one is the bookkeeping `rebuild()` had to learn: a hand that vanishes
    // mid-grip leaves the object held by ids nothing will ever move again.
    const body = MAIN.slice(MAIN.indexOf('function stopCamera('))
    expect(body).toMatch(/tracker\?\.stop\(\)/)
    expect(body).toMatch(/camera\?\.stop\(\)/)
    expect(body).toMatch(/handGrips\.clear\(\)/)
    expect(MAIN.indexOf('tracker?.stop()', MAIN.indexOf('function stopCamera('))).toBeLessThan(
      MAIN.indexOf('camera?.stop()', MAIN.indexOf('function stopCamera(')),
    )
    // Wired to the button, or it is a function nobody can call.
    expect(MAIN).toMatch(/stopCameraBtn\.addEventListener\('click'/)
  })

  it('shows the indicator exactly where the camera is started and stopped', () => {
    expect(MAIN).toMatch(/showCameraStatus\(true\)/)
    expect(MAIN).toMatch(/showCameraStatus\(false\)/)
  })

  it('is a toggle, not a one-way door', () => {
    // The curtain that carries "Use my hands" is hidden the moment play begins,
    // so a stop control that only stops leaves reloading the page as the only
    // way back to hands. The one handler has to branch.
    const handler = MAIN.slice(MAIN.indexOf("stopCameraBtn.addEventListener('click'"))
    const body = handler.slice(0, handler.indexOf('\n})'))
    expect(body).toMatch(/stopCamera\(\)/)
    expect(body).toMatch(/startCamera\(\)/)
  })

  it('reports a camera that will not start where the player can see it', () => {
    // `messageEl` is on the curtain and invisible once play has begun, which is
    // exactly when the chip's own "turn it back on" can fail.
    const failed = MAIN.slice(MAIN.indexOf('function cameraFailed('))
    expect(failed).toMatch(/cameraStatusText\.textContent/)
    expect(MAIN).not.toMatch(/messageEl\.textContent =\s*\n?\s*err instanceof CameraError/)
  })
})
