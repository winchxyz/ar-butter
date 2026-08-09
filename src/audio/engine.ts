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

const TUNING = {
  masterGain: 0.62,

  /** Hard cap on new one-shot voices per frame. */
  voiceBudget: 5,
  /** Hard cap on simultaneously sounding one-shots. */
  maxVoices: 26,

  shell: {
    freqMin: 1900,
    freqMax: 7800,
    qMin: 4,
    qMax: 13,
    decayMin: 0.010,
    decayMax: 0.038,
    gain: 0.55,
  },
  core: {
    freqMin: 190,
    freqMax: 820,
    qMin: 1.2,
    qMax: 3.5,
    decayMin: 0.070,
    decayMax: 0.180,
    gain: 0.7,
  },
  /** A plate levered off: lower and longer than a crack, and wetter. */
  pick: {
    freqMin: 700,
    freqMax: 2600,
    qMin: 2.0,
    qMax: 6.0,
    decayMin: 0.045,
    decayMax: 0.110,
    gain: 0.66,
  },
  /** A chip hitting the tray: the shortest sound in the build. */
  land: {
    freqMin: 1400,
    freqMax: 5200,
    qMin: 6,
    qMax: 16,
    decayMin: 0.008,
    decayMax: 0.030,
    gain: 0.5,
  },

  /**
   * Plate area that counts as "typical", mm². Bigger plates are pitched down by
   * sqrt of the ratio and get more gain; smaller ones up and quieter.
   */
  refAreaMm2: 90,

  /** How much simulated motion counts as "full" squelch. */
  motionFullScale: 0.85,
  squelchGain: 0.30,
  bedGain: 0.22,

  /** Smoothing time constants for the continuous layers, seconds. */
  bedAttack: 0.02,
  bedRelease: 0.22,

  /** Stereo width. 1.0 is hard-panned and fatiguing on headphones. */
  width: 0.72,
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

export class AsmrAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  private activeVoices = 0

  private crackleBedGain: GainNode | null = null
  private squelchBedGain: GainNode | null = null
  private squelchFilter: BiquadFilterNode | null = null

  private bedLevel = 0
  private squelchLevel = 0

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
    master.connect(comp)
    comp.connect(limiter)
    limiter.connect(ctx.destination)
    this.master = master

    this.noise = this.makeNoiseBuffer(ctx, 2)
    this.buildBeds(ctx, master)

    if (ctx.state === 'suspended') await ctx.resume()
  }

  private makeNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    return buffer
  }

  private makeLoopSource(ctx: AudioContext): AudioBufferSourceNode {
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    src.loop = true
    src.start()
    return src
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
    crackleGain.connect(master)
    this.crackleBedGain = crackleGain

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
    squelchGain.connect(master)
    this.squelchBedGain = squelchGain
    this.squelchFilter = squelchFilter
  }

  /**
   * @param events  fractures from this simulation step
   * @param motion  ButterSim.motion — mean particle speed
   * @param aspect  world half-width, used to pan events across the stereo field
   */
  update(events: readonly FractureEvent[], motion: number, aspect: number): void {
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
    this.updateBeds(ctx, overflow, motion)
  }

  private playFracture(
    ctx: AudioContext,
    master: GainNode,
    event: FractureEvent,
    when: number,
    aspect: number,
  ): void {
    const cfg =
      event.kind === 'shell'
        ? TUNING.shell
        : event.kind === 'core'
          ? TUNING.core
          : event.kind === 'pick'
            ? TUNING.pick
            : TUNING.land
    const energy = clamp01(event.energy)
    const jitter = Math.random()

    // A plate rings like its size: pitch falls as 1/sqrt(area), gain rises with
    // it. Clamped, because the shard distribution has a long tail and an
    // unclamped ratio turns the smallest chip into a dog whistle.
    const area = event.areaMm2 && event.areaMm2 > 0 ? event.areaMm2 : TUNING.refAreaMm2
    const sizePitch = Math.min(1.8, Math.max(0.55, Math.sqrt(TUNING.refAreaMm2 / area)))
    const sizeGain = Math.min(1.4, Math.max(0.5, Math.sqrt(area / TUNING.refAreaMm2)))

    const src = ctx.createBufferSource()
    src.buffer = this.noise
    // Varying playback rate decorrelates repeated hits from the same noise
    // buffer; without it a burst of cracks sounds like one looped sample.
    src.playbackRate.value = lerp(0.75, 1.45, Math.random())

    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    // Harder breaks ring higher and tighter — brittle failure is bright.
    filter.frequency.value = Math.min(
      16000,
      lerp(cfg.freqMin, cfg.freqMax, energy * 0.7 + jitter * 0.3) * sizePitch,
    )
    filter.Q.value = lerp(cfg.qMin, cfg.qMax, jitter)

    const gain = ctx.createGain()
    const decay = lerp(cfg.decayMax, cfg.decayMin, energy)
    const peak = cfg.gain * lerp(0.35, 1.0, energy) * sizeGain

    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.linearRampToValueAtTime(peak, when + 0.0012)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + decay)

    const panner = ctx.createStereoPanner()
    panner.pan.value = clamp01((event.x / Math.max(aspect, 0.001) + 1) / 2) * 2 - 1
    panner.pan.value *= TUNING.width

    src.connect(filter)
    filter.connect(gain)
    gain.connect(panner)
    panner.connect(master)

    const offset = Math.random() * (this.noise!.duration - decay - 0.01)
    src.start(when, Math.max(0, offset), decay + 0.02)

    this.activeVoices++
    src.onended = () => {
      this.activeVoices--
      src.disconnect()
      filter.disconnect()
      gain.disconnect()
      panner.disconnect()
    }
  }

  private updateBeds(ctx: AudioContext, overflow: number, motion: number): void {
    const now = ctx.currentTime

    const bedTarget = clamp01(overflow / 10) * TUNING.bedGain
    // Asymmetric smoothing: snap up with the crack, fall away slowly, so a burst
    // leaves a natural tail instead of cutting off the moment breaking stops.
    const bedTau = bedTarget > this.bedLevel ? TUNING.bedAttack : TUNING.bedRelease
    this.bedLevel = bedTarget
    this.crackleBedGain?.gain.setTargetAtTime(bedTarget, now, bedTau)

    const m = clamp01(motion / TUNING.motionFullScale)
    const squelchTarget = m * m * TUNING.squelchGain
    const squelchTau = squelchTarget > this.squelchLevel ? TUNING.bedAttack : TUNING.bedRelease
    this.squelchLevel = squelchTarget
    this.squelchBedGain?.gain.setTargetAtTime(squelchTarget, now, squelchTau)
    this.squelchFilter?.frequency.setTargetAtTime(180 + m * 520, now, 0.05)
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
