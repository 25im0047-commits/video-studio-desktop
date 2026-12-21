import { clamp } from '../shared/model'

// Stereo balance must never mix a left-only signal into the right speaker.
// Match FFmpeg's default mono -> stereo coefficients and cosine attenuation.
export function channelGains(volume: number, pan: number, mono: boolean) {
  const v = clamp(volume, 0, 16) * (mono ? Math.SQRT1_2 : 1),
    p = (clamp(pan, -1, 1) * Math.PI) / 2
  return [v * Math.cos(Math.max(0, p)), v * Math.cos(Math.min(0, p))]
}
export function createBus(ctx: BaseAudioContext, source: AudioNode, mono: boolean) {
  const stereo = ctx.createGain()
  stereo.channelCountMode = 'explicit'
  stereo.channelCount = 2
  stereo.channelInterpretation = 'speakers'
  const split = ctx.createChannelSplitter(2),
    outputs = [ctx.createGain(), ctx.createGain()],
    merge = ctx.createChannelMerger(2)
  source.connect(stereo).connect(split)
  outputs.forEach((g, i) => {
    split.connect(g, i, 0)
    g.connect(merge, 0, i)
  })
  merge.connect(ctx.destination)
  let fresh = true
  return {
    set(volume: number, pan: number) {
      const v = channelGains(volume, pan, mono)
      outputs.forEach((g, i) => {
        if (fresh) g.gain.setValueAtTime(v[i], ctx.currentTime)
        else g.gain.setTargetAtTime(v[i], ctx.currentTime, 0.005)
      })
      fresh = false
    },
    disconnect() {
      for (const node of [source, stereo, split, ...outputs, merge]) node.disconnect()
    },
  }
}
