import { media, type Asset } from './model'
export interface MaterialFile {
  file: string
  maps: Record<string, string>
}

// Parse only map options consumed by Three. Retain filenames with spaces as a single reference.
export function textureLine(line: string) {
  const match = line.trim().match(/^(map_Kd|map_Ks|map_Ke|map_bump|map_d|norm|bump|disp)\s+(.+)$/i)
  if (!match) return
  const [_, key, value] = match
  const words: string[] = value.trim().match(/"[^"]*"|'[^']*'|\S+/g) || []
  const opts: string[] = []
  while (words[0]?.startsWith('-') && words.length > 1) {
    const option = words.shift()!.toLowerCase()
    if (option === '-s' || option === '-o' || option === '-t') {
      const numbers: string[] = []
      while (numbers.length < 3 && words.length > 1 && Number.isFinite(Number(words[0])))
        numbers.push(words.shift()!)
      if (option !== '-t' && numbers.length) {
        while (numbers.length < 3) numbers.push(option === '-s' ? '1' : '0')
        opts.push(option, ...numbers)
      }
    } else if (option === '-bm' || option === '-mm')
      opts.push(option, ...words.splice(0, option === '-bm' ? 1 : 2))
    else if (
      [
        '-cc',
        '-clamp',
        '-blendu',
        '-blendv',
        '-texres',
        '-imfchan',
        '-type',
        '-boost',
        '-colorspace',
      ].includes(option)
    )
      words.shift()
    else {
      words.unshift(option)
      break
    }
  }
  const uri = words.join(' ').replace(/^"(.*)"$|^'(.*)'$/, '$1$2')
  return { key, options: opts, uri }
}
export function materialText(source: string, m: MaterialFile) {
  return source
    .split(/\r?\n/)
    .map((raw, i) => {
      const item = textureLine(raw)
      if (!item) return raw.replace(/\t/g, ' ')
      const key = m.maps[i]
      // A missing texture cannot trigger a network or local-file request.
      return key ? [item.key, ...item.options, media(key)].join(' ') : ''
    })
    .join('\n')
}
export function materialList(a: Asset): MaterialFile[] {
  return (
    a.materialFiles ??
    (a.ext === 'obj' && /^mtl:[a-f\d]{64}$/.test(a.note || '')
      ? [{ file: a.note!.slice(4), maps: {} }]
      : [])
  )
}
