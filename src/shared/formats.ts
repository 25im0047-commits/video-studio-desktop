export const formats: Record<string, string[]> = {
  mp4: ['libx264', 'h264_videotoolbox', 'hevc_videotoolbox'],
  mov: ['libx264', 'prores_ks', 'qtrle'],
  webm: ['libvpx-vp9'],
  gif: ['gif'],
  png: ['png'],
  wav: ['pcm_s16le'],
  mp3: ['libmp3lame'],
}
