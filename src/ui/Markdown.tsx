import { memo } from 'react'
function inline(s: string) {
  return s
    .split(/(\x60[^\x60]+\x60|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g)
    .map((v, i) => {
      if (!(i % 2)) return v.replace(/^\*\*(?=\S)/, '')
      if (v.startsWith('['))
        return (
          <span key={i}>
            {v.slice(1, v.indexOf(']'))} <small className="url">{v.slice(v.indexOf(']') + 2, -1)}</small>
          </span>
        )
      if (v.startsWith('**') || v.startsWith('__')) return <strong key={i}>{v.slice(2, -2)}</strong>
      if (v.startsWith('~~')) return <del key={i}>{v.slice(2, -2)}</del>
      return v.startsWith('*') ? <em key={i}>{v.slice(1, -1)}</em> : <code key={i}>{v.slice(1, -1)}</code>
    })
}
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      {text.split(/^\s*\x60{3}[^\n]*\n?/gm).map((body, k) =>
        k % 2 ? (
          <pre key={k}>{body}</pre>
        ) : (
          <div key={k}>
            {body.split(/\r?\n/).map((s, i) => {
              const row = s.trimStart()
              if (/^#{1,6} /.test(row))
                return (
                  <strong key={i} className="mdTitle">
                    {inline(row.replace(/^#+ +/, ''))}
                  </strong>
                )
              if (/^(-{3,}|\*{3,})$/.test(row)) return <hr key={i} />
              if (row.startsWith('> ')) return <blockquote key={i}>{inline(row.slice(2))}</blockquote>
              return <div key={i}>{s ? inline(s.replace(/^(\s*)[-*+] /, '$1• ')) : <br />}</div>
            })}
          </div>
        ),
      )}
    </div>
  )
})
