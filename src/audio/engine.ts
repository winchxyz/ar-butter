/**
 * Procedural ASMR audio.
 *
 * Everything is synthesised from noise — no samples. That is a deliberate call:
 * the entire appeal of this toy is that the sound is causally locked to your
 * hand, and a sample library can only ever be triggered, never *driven*. Grain
 * density, filter centre and decay all follow the simulation continuously, so
 * pressing slowly gives a slow crackle and a fast tear gives a sharp rip. It
 * also sidesteps foley licensing entirely, which matters for a Steam release.
 *
 * Two families of sound:
 *
 *   ONE-SHOTS — one per shell fracture. Short filtered noise burst, panned to
 *   where the crack happened. This is the crisp "tk-tk-krrk" of wax.
 *
 *   BEDS — two continuous layers whose gain follows the simulation: a crackle
 *   bed that absorbs fracture events beyond the per-frame voice budget, and a
 *   low squelch bed driven by how fast the butter is deforming.
 *
 * The bed matters more than it sounds. Cracking a large area breaks hundreds of
 * links in a few frames; spawning a voice for each machine-guns horribly and
 * blows the node budget. Spending the budget on the loudest few and pouring the
 * rest into a bed gives density without mush.
 */
/** A discrete break in the material. The audio engine turns these into clicks. */
export interface FractureEvent {
  x: number
  y: number
  /** 0..1. Drives loudness and brightness — a big tear should sound like one. */
  energy: number
  /**
   * shell — crisp wax crackle, a bond opening.
   * core  — duller, wetter tear.
   * pick  — a plate levered off the butter. Brittle fracture is over by this
   *         point; what is left is adhesion giving way, so it is lower, longer
   *         and wetter than a crack, with some body under it.
   * land  — a chip hitting the tray. Very short, and pitched by SIZE rather
   *         than by force, which is what tells a big slab from a crumb.
   */
  kind: 'shell' | 'core' | 'pick' | 'land'
  /**
   * Plate area, mm². Research is specific: gain proportional to area and pitch
   * to 1/sqrt(area) — a plate rings like a plate of its size. This was computed
   * per shard, carried on the sim event, and then dropped by the adapter.
   */
  areaMm2?: number
}

export const TUNING = {
  masterGain: 0.62,

  /** Hard cap on new one-shot voices per frame. */
  voiceBudget: 5,
  /** Hard cap on simultaneously sounding one-shots. */
  maxVoices: 26,


  /**
   * Plate area that counts as "typical", mm². Bigger plates are pitched down by
   * sqrt of the ratio and get more gain; smaller ones up and quieter.
   */
  refAreaMm2: 90,

  /** How much simulated motion counts as "full" squelch. */
  motionFullScale: 0.85,
  /**
   * Motion below this makes NO squelch at all, m/s of `core.motion`.
   *
   * A gate, not a taper, and it exists because the owner reported a constant
   * "wind" under the whole scene. The squelch bed is filtered noise driven by
   * how fast the body is deforming, and with hand tracking it is never driven
   * by zero: the tracker's own jitter moves the contacts every frame. Measured
   * on an untouched object, `core.motion` reads 1.6e-13 and the bed is silent;
   * with a hand present it is jitter that sets the floor, and the bed hums
   * forever at that floor because `setTargetAtTime` only ever approaches zero.
   *
   * Same root cause as the wax being harvested by the tracker rather than the
   * player — see `ShellSim.disturb`, which answers it by judging velocity over
   * a 0.35 s window rather than between two samples. This is the cheap half of
   * that answer for a quantity nobody grips with.
   */
  motionGate: 0.02,
  /** Bottom of the pleasant-touch band, m/s. Below this a hand is barely moving. */
  pleasantLow: 0.01,
  /** Top of it. Above this the response dulls off. */
  pleasantHigh: 0.1,
  /** Load below which the coating is merely held, and must be silent. */
  creakKnee: 0.45,
  /**
   * Load at which the creak is as loud and bright as it gets.
   *
   * Three, not one, and the difference is the whole tell. A bond at load 1 is at
   * its threshold, so it is tempting to call that full scale — but peak load is
   * the WORST bond in the shell, and in a real caliper squeeze it runs far past
   * that while bonds break in bursts. Measured through the shipped mapper as the
   * gap closes: 4.81, then 3.02, then 1.46. Against a full scale of 1 the entire
   * squeeze pinned at maximum and the tell was a switch rather than a rise.
   */
  creakFullLoad: 3,
  /**
   * Strained bonds at which the creak is as broad as it gets. Measured on the
   * same squeeze: 98, 76, 46. Twenty-four saturated before a hand had closed.
   */
  creakFullBonds: 80,
  /**
   * Creak level at full load. **ZERO: it read as wind, not as wax.**
   *
   * The owner: "когда я начинаю жать масло, то появляется звук ветра". He is
   * describing this bed exactly — it is bandpass noise whose gain and centre
   * both rise with `ShellSim.peakLoad`, so a squeeze sweeps a filter across a
   * hiss, and that is the recipe for wind whatever it was meant to be.
   *
   * The intent was right and is kept in the code below: fracture is
   * Weibull-scattered and cannot be predicted, but the shell already reports how
   * loaded its worst intact bond is, so tension can RISE INTO a crack instead of
   * the crack arriving out of silence. What is wrong is the material. Real wax
   * creak is a stick-slip event train — short, irregular, grainy — and a smooth
   * bandpass sweep has none of that structure. Q of 9 was chosen to stop it
   * reading as hiss and it is not enough; the honest fix is a different
   * generator, not a different Q.
   *
   * It is the SECOND thing the owner has called wind. The first was the squelch
   * bed humming on tracker jitter, answered by `motionGate` above. This one is
   * not jitter: it is doing what it was built to do, and what it was built to do
   * sounds wrong. Turning it up again needs a generator with grain, and the
   * mapper (`AsmrAudio.creak`, still gated) is ready for one.
   */
  creakGain: 0,
  squelchGain: 0.30,
  bedGain: 0.22,

  /** Smoothing time constants for the continuous layers, seconds. */
  bedAttack: 0.02,
  bedRelease: 0.22,

  /** Stereo width. 1.0 is hard-panned and fatiguing on headphones. */
  width: 0.72,

  /**
   * Master EQ, and every one of these is a CUT.
   *
   * The instinct with a crunch is to brighten it. The evidence says the
   * opposite: tingle intensity correlates with LOWER amplitude around 5 kHz, and
   * boosting there is exactly what makes a build sound cheap and brittle. The
   * engine was not merely missing the dip — it was pointed the wrong way, since
   * the shell one-shot bandpass sweeps to 7.8 kHz and lands crack energy at
   * about 5.7 kHz with nothing pulling it back.
   *
   * Four stages: the 5 kHz dip itself, a smaller one at 3.5 kHz where the ear is
   * next most sensitive, a shelf taking the whole top down a little, and a
   * roll-off above 10 kHz where there is nothing but hiss to lose.
   */
  eq: {
    dipHz: 5000,
    dipDb: -5.0,
    // 1.6, not the 1.1 this started at. Two overlapping peaking cuts add up,
    // and at the wider Q the 3.5 kHz shoulder came out at -5.3 dB against
    // -6.3 at 5 kHz — a broad scoop across the whole presence region rather
    // than a dip AT the frequency the evidence actually names. Measured shape
    // now: 3.5 kHz -2.9, 5 kHz -5.6, 6 kHz -4.2, and 5 kHz is the minimum.
    dipQ: 1.6,
    upperDipHz: 3500,
    upperDipDb: -1.0,
    upperDipQ: 1.4,
    shelfHz: 6000,
    shelfDb: -3.0,
    rollOffHz: 10500,
  },

  /**
   * Haas offset between the two bed channels, seconds.
   *
   * Belt to the braces of independent per-channel noise. Under ~10 ms the ear
   * fuses the two into one wide image rather than hearing an echo, and 5 ms sits
   * comfortably inside that.
   */
  bedHaas: 0.005,
}

/**
 * How each event type sits relative to the MATERIAL's own voice.
 *
 * The material supplies the absolute pitch and ring; these are the offsets that
 * make a crack, a plate coming away and a chip landing distinct events in the
 * same material rather than four unrelated sounds.
 */
const KIND = {
  shell: { hz: 1.0, q: 1.0, decay: 1.0, gain: 0.55 },
  core: { hz: 0.22, q: 0.12, decay: 4.0, gain: 0.7 },
  /** Adhesion letting go, not brittle fracture: lower, longer, wetter. */
  pick: { hz: 0.55, q: 0.28, decay: 2.4, gain: 0.66 },
  /** A chip on the tray. The shortest sound in the build. */
  land: { hz: 1.3, q: 0.5, decay: 0.55, gain: 0.5 },
} as const

/**
 * Inharmonic partial ratios.
 *
 * A struck plate is NOT harmonic — its overtones sit at irrational-ish ratios,
 * which is exactly why a snapping shard reads as a solid object rather than as a
 * musical note. These are the first few for a free plate, rounded.
 */
const PARTIALS = [1.0, 2.04, 3.41] as const

/** Per-coating voice, taken straight from the preset's `audio` block. */
export interface CoatingVoice {
  f0: number
  q: number
  nModes: number
  noiseRatio: number
  crackleLambda: number
}

const DEFAULT_VOICE: CoatingVoice = {
  f0: 1200,
  q: 30,
  nModes: 12,
  noiseRatio: 0.45,
  crackleLambda: 900,
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

export class AsmrAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  /** End of the chain, after the limiter. What a recording should hear. */
  private tail: AudioNode | null = null

  /**
   * A stream of exactly what the speakers are getting.
   *
   * The whole premise is a clip somebody shares, and the sound is SYNTHESISED —
   * a screen recorder captures none of it unless the user knows to turn on tab
   * audio, which nobody does. Tapping after the limiter means the recording has
   * the same glue and the same ceiling as the live mix rather than a raw sum
   * that clips the moment two plates go at once.
   */
  captureStream(): MediaStream | null {
    if (!this.ctx || !this.tail) return null
    const dest = this.ctx.createMediaStreamDestination()
    this.tail.connect(dest)
    return dest.stream
  }
  private noise: AudioBuffer | null = null
  private activeVoices = 0

  private crackleBedGain: GainNode | null = null
  private crackleFilter: BiquadFilterNode | null = null
  private squelchBedGain: GainNode | null = null
  private squelchFilter: BiquadFilterNode | null = null
  private strainBedGain: GainNode | null = null
  private strainFilter: BiquadFilterNode | null = null
  private strainLevel = 0

  private bedLevel = 0
  private squelchLevel = 0
  private voice: CoatingVoice = DEFAULT_VOICE

  /**
   * Adopt a coating's voice.
   *
   * Every preset has carried `f0`/`q`/`nModes`/`noiseRatio`/`crackleLambda`
   * since the material system was written, and `AsmrAudio` never received a
   * `CoatingMaterial` at all — so all five coatings sounded identical, which
   * removed most of the reason to have five. Chocolate is authored as one tonal
   * SNAP at 800 Hz and sugar glass as a 5 kHz shatter; on the ear they were the
   * same click.
   */
  setCoating(voice: CoatingVoice): void {
    this.voice = voice
    if (this.crackleFilter && this.ctx) {
      // Craze rate sets the bed's character: sugar glass at lambda 5000 fizzes
      // high and fine, soft wax at 60 is a low dry rustle.
      const hz = Math.min(7000, 900 + Math.sqrt(voice.crackleLambda) * 55)
      this.crackleFilter.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.08)
    }
  }

  get running(): boolean {
    return this.ctx !== null && this.ctx.state === 'running'
  }

  /** Must be called from a user gesture — browsers refuse to start audio otherwise. */
  async start(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume()
      return
    }

    const ctx = new AudioContext({ latencyHint: 'interactive' })
    this.ctx = ctx

    // Gentle glue compression. ASMR listeners are usually on headphones with the
    // volume up; an unexpected transient peak is genuinely unpleasant.
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -20
    comp.knee.value = 22
    comp.ratio.value = 3.5
    comp.attack.value = 0.004
    comp.release.value = 0.18

    // A BRICKWALL after the glue, and this one is a safety device rather than a
    // mix choice. The target loudness here is deliberately low, which means
    // players turn their system volume up to hear it — so an unlimited transient
    // reaches the ear at whatever level that dial happens to be at. A hard knee
    // at ratio 20 with a near-instant attack caps it. Everything upstream can
    // then be as impulsive as the material wants without becoming a hazard.
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -3
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.001
    limiter.release.value = 0.06

    const master = ctx.createGain()
    master.gain.value = TUNING.masterGain

    // master -> EQ -> glue -> brickwall -> out. The EQ sits BEFORE the
    // dynamics, so the compressor is not reacting to energy the EQ is about to
    // remove and then pumping in sympathy with it.
    const [eqIn, eqOut] = AsmrAudio.buildEq(ctx)
    master.connect(eqIn)
    eqOut.connect(comp)
    comp.connect(limiter)
    limiter.connect(ctx.destination)
    this.master = master
    this.tail = limiter

    this.noise = this.makeNoiseBuffer(ctx, 2)
    this.buildBeds(ctx, master)

    if (ctx.state === 'suspended') await ctx.resume()
  }

  /**
   * TWO channels of INDEPENDENT noise, not one channel played to both ears.
   *
   * This is the single biggest lever in the whole engine and it costs one extra
   * loop. ASMR rating correlates r = -0.89 with interaural cross-correlation —
   * the strongest single correlate in the research — and a mono buffer wired to
   * both ears is ICC = 1.0, the worst possible value. "Skip HRTF" was the easy
   * half of the recommendation and was satisfied by accident; decorrelation is
   * the half that carries the effect.
   */
  private makeNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds)
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c)
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    }
    return buffer
  }

  /**
   * The master EQ chain, returned as [input, output] so callers can splice it in.
   *
   * Split out so it can be built into an OfflineAudioContext and measured. The
   * response is asserted rather than eyeballed — see `measureEq`.
   */
  static buildEq(ctx: BaseAudioContext): [AudioNode, AudioNode] {
    const e = TUNING.eq

    const dip = ctx.createBiquadFilter()
    dip.type = 'peaking'
    dip.frequency.value = e.dipHz
    dip.Q.value = e.dipQ
    dip.gain.value = e.dipDb

    const upper = ctx.createBiquadFilter()
    upper.type = 'peaking'
    upper.frequency.value = e.upperDipHz
    upper.Q.value = e.upperDipQ
    upper.gain.value = e.upperDipDb

    const shelf = ctx.createBiquadFilter()
    shelf.type = 'highshelf'
    shelf.frequency.value = e.shelfHz
    shelf.gain.value = e.shelfDb

    const roll = ctx.createBiquadFilter()
    roll.type = 'lowpass'
    roll.frequency.value = e.rollOffHz
    roll.Q.value = 0.707

    dip.connect(upper)
    upper.connect(shelf)
    shelf.connect(roll)
    return [dip, roll]
  }

  /**
   * Magnitude response of the master EQ in dB at the given frequencies.
   *
   * Exists so the shape can be asserted instead of trusted: `getFrequencyResponse`
   * gives the exact analytic response, so "is there really a dip at 5 kHz" is a
   * number rather than an opinion.
   */
  static measureEq(ctx: BaseAudioContext, freqs: readonly number[]): number[] {
    const e = TUNING.eq
    const specs: Array<[BiquadFilterType, number, number, number]> = [
      ['peaking', e.dipHz, e.dipQ, e.dipDb],
      ['peaking', e.upperDipHz, e.upperDipQ, e.upperDipDb],
      ['highshelf', e.shelfHz, 0.707, e.shelfDb],
      ['lowpass', e.rollOffHz, 0.707, 0],
    ]
    const f = new Float32Array(freqs)
    const total = new Float32Array(freqs.length).fill(1)
    const mag = new Float32Array(freqs.length)
    const phase = new Float32Array(freqs.length)
    for (const [type, hz, q, gain] of specs) {
      const b = ctx.createBiquadFilter()
      b.type = type
      b.frequency.value = hz
      b.Q.value = q
      b.gain.value = gain
      b.getFrequencyResponse(f, mag, phase)
      for (let i = 0; i < total.length; i++) total[i]! *= mag[i]!
    }
    return Array.from(total, (m) => 20 * Math.log10(m))
  }

  private makeLoopSource(ctx: AudioContext): AudioBufferSourceNode {
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    src.loop = true
    src.start()
    return src
  }

  /**
   * Wrap a stereo signal in a Haas offset: right ear delayed a few milliseconds.
   *
   * The channels already carry independent noise, so this is not what creates
   * the width — it deepens it, and it costs one delay node. Splitting and
   * re-merging explicitly is necessary because a DelayNode applied to the whole
   * stereo signal would delay both ears equally and change nothing.
   */
  private haas(ctx: BaseAudioContext, source: AudioNode, out: AudioNode): void {
    const split = ctx.createChannelSplitter(2)
    const merge = ctx.createChannelMerger(2)
    const delay = ctx.createDelay(0.05)
    delay.delayTime.value = TUNING.bedHaas

    source.connect(split)
    split.connect(merge, 0, 0)
    split.connect(delay, 1)
    delay.connect(merge, 0, 1)
    merge.connect(out)
  }

  private buildBeds(ctx: AudioContext, master: GainNode): void {
    // Crackle bed: bright, band-limited noise standing in for the fractures we
    // could not afford to voice individually.
    const crackleSrc = this.makeLoopSource(ctx)
    const crackleFilter = ctx.createBiquadFilter()
    crackleFilter.type = 'bandpass'
    crackleFilter.frequency.value = 3400
    crackleFilter.Q.value = 1.1
    const crackleGain = ctx.createGain()
    crackleGain.gain.value = 0
    crackleSrc.connect(crackleFilter)
    crackleFilter.connect(crackleGain)
    this.haas(ctx, crackleGain, master)
    this.crackleBedGain = crackleGain
    this.crackleFilter = crackleFilter
    this.setCoating(this.voice)

    // Squelch bed: the dull, wet body of soft material moving. Its cutoff opens
    // with motion so faster deformation also sounds brighter, not just louder.
    const squelchSrc = this.makeLoopSource(ctx)
    const squelchFilter = ctx.createBiquadFilter()
    squelchFilter.type = 'lowpass'
    squelchFilter.frequency.value = 220
    squelchFilter.Q.value = 6
    const squelchGain = ctx.createGain()
    squelchGain.gain.value = 0
    squelchSrc.connect(squelchFilter)
    squelchFilter.connect(squelchGain)
    this.haas(ctx, squelchGain, master)
    this.squelchBedGain = squelchGain
    this.squelchFilter = squelchFilter

    // Strain bed: the coating creaking under load, before anything breaks.
    //
    // This is the anticipation tell, and it is a MEASUREMENT rather than a
    // prediction, which is why it exists at all — an earlier attempt to forecast
    // a crack 750-1500 ms ahead failed on the simple ground that Weibull-
    // scattered fracture is not knowable that far out. The shell already reports
    // how loaded its worst intact bond is, every step, and wax under load really
    // does creak before it snaps. Sonifying the state costs nothing and lands
    // every crack on top of a rising tension instead of out of silence.
    //
    // Narrow and high, unlike the squelch: creak is a resonant, almost tonal
    // sound, and the Q is what stops it reading as hiss.
    const strainSrc = this.makeLoopSource(ctx)
    const strainFilter = ctx.createBiquadFilter()
    strainFilter.type = 'bandpass'
    strainFilter.frequency.value = 900
    strainFilter.Q.value = 9
    const strainGain = ctx.createGain()
    strainGain.gain.value = 0
    strainSrc.connect(strainFilter)
    strainFilter.connect(strainGain)
    this.haas(ctx, strainGain, master)
    this.strainBedGain = strainGain
    this.strainFilter = strainFilter
  }

  /**
   * @param events  fractures from this simulation step
   * @param motion  ButterSim.motion — mean particle speed
   * @param aspect  world half-width, used to pan events across the stereo field
   */
  update(
    events: readonly FractureEvent[],
    motion: number,
    aspect: number,
    load = 0,
    strained = 0,
  ): void {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !master || ctx.state !== 'running') return

    const now = ctx.currentTime

    // Spend the voice budget on the biggest cracks; the rest feed the bed.
    const sorted = events.length > TUNING.voiceBudget
      ? [...events].sort((a, b) => b.energy - a.energy)
      : events

    let voiced = 0
    for (const event of sorted) {
      if (voiced >= TUNING.voiceBudget || this.activeVoices >= TUNING.maxVoices) break
      this.playFracture(ctx, master, event, now, aspect)
      voiced++
    }

    const overflow = Math.max(0, events.length - voiced)
    this.updateBeds(ctx, overflow, motion, load, strained)
  }

  /**
   * Load to creak level and pitch, as a pure function so it can be measured
   * without an audio graph.
   *
   * The knee matters more than the shape. Below it the shell is merely being
   * held and must be silent, or the toy hisses whenever a hand is anywhere near
   * it; above it every extra bit of load is audible, because that band is the
   * whole tell. Measured on a real squeeze, an untouched shell sits at exactly
   * 0.00 and a working one at 0.82-1.03, so the knee goes at 0.45 — clear of
   * rest, well below anything that is actually straining.
   */
  /**
   * How much of the sound a hand at this speed earns, 0-1.
   *
   * Pleasant-touch afferents fire hardest at 1-10 cm/s, and that is not a
   * metaphor — it is the band the whole genre lives in. Slow hands should get
   * the richest, most detailed response and fast flailing a dull one, which is
   * good for the mood and doubles as an anti-spam mechanic: you cannot shake
   * the toy into making a satisfying noise.
   *
   * Rises to 1 across the pleasant band and falls away above it, rather than
   * simply increasing with speed the way the squelch bed alone did.
   */
  static touchQuality(speed: number): number {
    if (speed <= 0) return 0
    if (speed < TUNING.pleasantLow) return speed / TUNING.pleasantLow
    if (speed <= TUNING.pleasantHigh) return 1
    // Halves for every doubling past the band, so a flail is quiet but never
    // silent — silence would read as a bug rather than as a reprimand.
    return Math.max(0.15, TUNING.pleasantHigh / speed)
  }

  static creak(load: number, strained: number): { gain: number; hz: number } {
    const t = clamp01(
      (load - TUNING.creakKnee) / (TUNING.creakFullLoad - TUNING.creakKnee),
    )
    // Squared, so the creak stays discreet through the middle of a squeeze and
    // only asserts itself near the break.
    const breadth = clamp01(strained / TUNING.creakFullBonds)
    return {
      // SHAPE, not level. `creakGain` is applied by the caller, so the tell's
      // response stays gated by `engine.test.ts` while the bed itself is
      // silenced by a tuning constant — see `creakGain`. Folding the two
      // together meant zeroing the level deleted the gates for the mapping.
      gain: t * t * (0.45 + 0.55 * breadth),
      hz: 620 + t * 900,
    }
  }

  private playFracture(
    ctx: AudioContext,
    master: GainNode,
    event: FractureEvent,
    when: number,
    aspect: number,
  ): void {
    const k = KIND[event.kind]
    const v = this.voice
    const energy = clamp01(event.energy)
    const jitter = Math.random()

    // A plate rings like its size: pitch falls as 1/sqrt(area), gain rises with
    // it. Clamped, because the shard distribution has a long tail and an
    // unclamped ratio turns the smallest chip into a dog whistle.
    const area = event.areaMm2 && event.areaMm2 > 0 ? event.areaMm2 : TUNING.refAreaMm2
    const sizePitch = Math.min(1.8, Math.max(0.55, Math.sqrt(TUNING.refAreaMm2 / area)))
    const sizeGain = Math.min(1.4, Math.max(0.5, Math.sqrt(area / TUNING.refAreaMm2)))

    // The material sets the pitch and the ring; the KIND offsets place this
    // event within that material. Harder breaks ring a little higher.
    const baseHz = Math.min(
      15000,
      v.f0 * k.hz * sizePitch * lerp(0.82, 1.25, energy * 0.7 + jitter * 0.3),
    )
    const q = Math.max(0.7, v.q * k.q)
    // Ring time follows Q: a high-Q resonator IS a long one. Chocolate at q 45
    // sustains; soft wax at q 6 thuds and stops.
    const decay = Math.min(0.5, Math.max(0.008, (q / 40) * 0.09 * k.decay * lerp(1.3, 0.7, energy)))
    const peak = k.gain * lerp(0.35, 1.0, energy) * sizeGain

    const src = ctx.createBufferSource()
    src.buffer = this.noise
    // Varying playback rate decorrelates repeated hits from the same noise
    // buffer; without it a burst of cracks sounds like one looped sample.
    src.playbackRate.value = lerp(0.75, 1.45, Math.random())

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.linearRampToValueAtTime(peak, when + 0.0012)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + decay)

    const panner = ctx.createStereoPanner()
    panner.pan.value = clamp01((event.x / Math.max(aspect, 0.001) + 1) / 2) * 2 - 1
    panner.pan.value *= TUNING.width

    // A struck plate is a handful of INHARMONIC resonances plus broadband noise,
    // and `noiseRatio` is the balance between them. That balance is the whole
    // difference between the five coatings: chocolate (noise 0.25, q 45) is
    // nearly pure tone and reads as one SNAP; sugar glass (q 60 at 5 kHz) rings
    // glassy; soft wax (noise 0.85, q 6) is essentially a dull thud. One shared
    // bandpass could never express that, which is why every coating used to
    // sound the same.
    const tonal = 1 - clamp01(v.noiseRatio)
    const modes = Math.max(1, Math.min(PARTIALS.length, Math.round(v.nModes / 6)))
    const nodes: AudioNode[] = [src, gain, panner]

    const broadband = ctx.createBiquadFilter()
    broadband.type = 'bandpass'
    broadband.frequency.value = baseHz
    broadband.Q.value = Math.max(0.8, Math.min(6, q * 0.12))
    const noiseGain = ctx.createGain()
    noiseGain.gain.value = clamp01(v.noiseRatio) * 0.9 + 0.1
    src.connect(broadband)
    broadband.connect(noiseGain)
    noiseGain.connect(gain)
    nodes.push(broadband, noiseGain)

    if (tonal > 0.02) {
      for (let m = 0; m < modes; m++) {
        const hz = baseHz * PARTIALS[m]!
        if (hz > 16000) break
        const res = ctx.createBiquadFilter()
        res.type = 'bandpass'
        res.frequency.value = hz
        res.Q.value = Math.min(60, q)
        const mg = ctx.createGain()
        // Higher partials are quieter, as they are in anything struck.
        mg.gain.value = (tonal * 1.6) / (m + 1)
        src.connect(res)
        res.connect(mg)
        mg.connect(gain)
        nodes.push(res, mg)
      }
    }

    gain.connect(panner)
    panner.connect(master)

    const offset = Math.random() * (this.noise!.duration - decay - 0.01)
    src.start(when, Math.max(0, offset), decay + 0.02)

    this.activeVoices++
    src.onended = () => {
      this.activeVoices--
      for (const n of nodes) n.disconnect()
    }
  }

  private updateBeds(
    ctx: AudioContext,
    overflow: number,
    motion: number,
    load = 0,
    strained = 0,
  ): void {
    const now = ctx.currentTime

    const bedTarget = clamp01(overflow / 10) * TUNING.bedGain
    // Asymmetric smoothing: snap up with the crack, fall away slowly, so a burst
    // leaves a natural tail instead of cutting off the moment breaking stops.
    const bedTau = bedTarget > this.bedLevel ? TUNING.bedAttack : TUNING.bedRelease
    this.bedLevel = bedTarget
    this.crackleBedGain?.gain.setTargetAtTime(bedTarget, now, bedTau)

    // Gated, then rescaled, so the bed is EXACTLY zero under the gate rather
    // than merely small. See `motionGate`: a hand in frame never delivers zero
    // motion, and an exponential approach to zero never arrives.
    const m = clamp01(
      (motion - TUNING.motionGate) / (TUNING.motionFullScale - TUNING.motionGate),
    )
    // Weighted by how PLEASANT the speed is, not just how fast it is. The bed
    // used to grow with m^2 all the way up, so the loudest the toy ever got was
    // somebody shaking it.
    const quality = AsmrAudio.touchQuality(motion)
    const squelchTarget = m * m * quality * TUNING.squelchGain
    const squelchTau = squelchTarget > this.squelchLevel ? TUNING.bedAttack : TUNING.bedRelease
    this.squelchLevel = squelchTarget
    this.squelchBedGain?.gain.setTargetAtTime(squelchTarget, now, squelchTau)
    this.squelchFilter?.frequency.setTargetAtTime(180 + m * 520, now, 0.05)

    const creak = AsmrAudio.creak(load, strained)
    // Rises with the squeeze and falls away slowly, like the material relaxing:
    // the same asymmetry the crackle bed uses, for the same reason.
    const creakTau = creak.gain > this.strainLevel ? TUNING.bedAttack : TUNING.bedRelease
    const creakLevel = creak.gain * TUNING.creakGain
    this.strainLevel = creakLevel
    this.strainBedGain?.gain.setTargetAtTime(creakLevel, now, creakTau)
    this.strainFilter?.frequency.setTargetAtTime(creak.hz, now, 0.08)
  }

  /**
   * Interaural cross-correlation of a bed, rendered offline. 1 = mono, 0 = fully
   * decorrelated.
   *
   * Uses the same `makeNoiseBuffer` and `haas` the live graph does, so this
   * measures the shipping code rather than a reimplementation of it. The figure
   * matters more than it looks: ASMR rating correlates r = -0.89 with this
   * number, making it the strongest single correlate in the research, and the
   * engine used to sit at exactly 1.0.
   */
  async measureDecorrelation(seconds = 0.5): Promise<number> {
    const rate = 48000
    const offline = new OfflineAudioContext(2, Math.floor(rate * seconds), rate)
    const buffer = this.makeNoiseBuffer(offline, seconds + 0.2)

    const src = offline.createBufferSource()
    src.buffer = buffer
    src.loop = true

    const gain = offline.createGain()
    gain.gain.value = 1
    src.connect(gain)
    this.haas(offline, gain, offline.destination)
    src.start()

    const rendered = await offline.startRendering()
    const L = rendered.getChannelData(0)
    const R = rendered.getChannelData(1)

    // Skip the head, where the delayed channel is still silent and would drag
    // the correlation toward zero for the wrong reason.
    const from = Math.floor(rate * 0.05)
    let sumLR = 0
    let sumLL = 0
    let sumRR = 0
    for (let i = from; i < L.length; i++) {
      sumLR += L[i]! * R[i]!
      sumLL += L[i]! * L[i]!
      sumRR += R[i]! * R[i]!
    }
    const denom = Math.sqrt(sumLL * sumRR)
    return denom > 0 ? sumLR / denom : 0
  }

  setMuted(muted: boolean): void {
    if (!this.master || !this.ctx) return
    this.master.gain.setTargetAtTime(
      muted ? 0 : TUNING.masterGain,
      this.ctx.currentTime,
      0.05,
    )
  }

  async dispose(): Promise<void> {
    await this.ctx?.close()
    this.ctx = null
    this.master = null
  }
}
