import type { ReactNode } from 'react'

/** Bold (**x**) and italic (*x*) inside one line of text. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).filter(Boolean).map((p, i) =>
    p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong>
    : p.startsWith('*') ? <em key={i}>{p.slice(1, -1)}</em>
    : p)
}

/**
 * A very small Markdown reader for the About and changelog text: ## and ### headings, "- " bullets,
 * paragraphs, **bold** and *italic*. Anything fancier is shown as plain text.
 */
export default function Markdown({ source }: { source: string }) {
  const out: ReactNode[] = []
  let bullets: string[] = []
  const flush = () => {
    if (bullets.length) out.push(<ul key={`u${out.length}`} className="md-list">{bullets.map((b, i) => <li key={i}>{inline(b)}</li>)}</ul>)
    bullets = []
  }
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (line.startsWith('- ')) { bullets.push(line.slice(2)); continue }
    flush()
    if (line.startsWith('### ')) out.push(<h4 key={out.length} className="md-h4">{inline(line.slice(4))}</h4>)
    else if (line.startsWith('## ')) out.push(<h3 key={out.length} className="md-h3">{inline(line.slice(3))}</h3>)
    else if (line.trim()) out.push(<p key={out.length} className="md-p">{inline(line)}</p>)
  }
  flush()
  return <div className="md">{out}</div>
}
