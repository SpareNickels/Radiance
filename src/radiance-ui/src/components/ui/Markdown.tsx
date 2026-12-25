import type { ReactNode } from 'react'

/** Bold (**x**), italic (*x*), `code` and [links](https://…) inside one line of text. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*[^*\s][^*]*\*)/g).filter(Boolean).map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{inline(p.slice(2, -2))}</strong>
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) return <code key={i}>{p.slice(1, -1)}</code>
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(p)
    if (link) return <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>
    return p
  })
}

/**
 * A small Markdown reader for the About and changelog text: ## and ### headings, "- " bullets (and one level of indented
 * ones), "1. " numbered lists, paragraphs (lines that follow each other join into one), ---, and bold, italic, `code` and
 * links inside lines. Anything fancier is shown as plain text.
 */
export default function Markdown({ source }: { source: string }) {
  const out: ReactNode[] = []
  let list: { ordered: boolean; items: { text: string; sub: string[] }[] } | null = null
  let para: string[] = []
  const flushList = () => {
    if (!list) return
    const Tag = list.ordered ? 'ol' : 'ul'
    out.push(
      <Tag key={`l${out.length}`} className={list.ordered ? 'md-list md-ol' : 'md-list'}>
        {list.items.map((it, i) => (
          <li key={i}>{inline(it.text)}{it.sub.length > 0 && <ul className="md-list md-sub">{it.sub.map((s, j) => <li key={j}>{inline(s)}</li>)}</ul>}</li>
        ))}
      </Tag>)
    list = null
  }
  const flushPara = () => {
    if (para.length) out.push(<p key={`p${out.length}`} className="md-p">{inline(para.join(' '))}</p>)
    para = []
  }
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trimEnd()
    const bullet = /^(\s*)[-*] (.*)$/.exec(line), num = /^(\s*)\d+[.)] (.*)$/.exec(line)
    if (bullet || num) {
      flushPara()
      const m = (bullet ?? num)!, ordered = !bullet, nested = m[1].length >= 2
      if (nested && list && list.items.length) { list.items[list.items.length - 1].sub.push(m[2]); continue }
      if (list && list.ordered !== ordered) flushList()
      list ??= { ordered, items: [] }
      list.items.push({ text: m[2], sub: [] })
      continue
    }
    if (list && /^\s+\S/.test(line) && list.items.length) { list.items[list.items.length - 1].text += ' ' + line.trim(); continue }   // a wrapped bullet
    flushList()
    if (line.startsWith('### ')) { flushPara(); out.push(<h4 key={out.length} className="md-h4">{inline(line.slice(4))}</h4>) }
    else if (line.startsWith('## ')) { flushPara(); out.push(<h3 key={out.length} className="md-h3">{inline(line.slice(3))}</h3>) }
    else if (/^-{3,}$/.test(line)) { flushPara(); out.push(<hr key={out.length} className="md-hr" />) }
    else if (line.trim()) para.push(line.trim())
    else flushPara()
  }
  flushList(); flushPara()
  return <div className="md">{out}</div>
}
