export type NameplateStyle = 'brushedaluminum' | 'steelstamped'

interface Props {
  text:        string
  style?:      NameplateStyle
  showRivets?: boolean
}

export default function Nameplate({ text, style = 'brushedaluminum', showRivets = true }: Props) {
  return (
    <div className={`nameplate np-${style}`}>
      {showRivets && <span className="np-rivet" />}
      <span className="np-text">{text}</span>
      {showRivets && <span className="np-rivet" />}
    </div>
  )
}