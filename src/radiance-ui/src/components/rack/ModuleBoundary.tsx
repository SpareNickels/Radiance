import { Component, type ReactNode } from 'react'

/** Keeps one module's failure from taking the whole screen with it: the module shows what went wrong and a way to retry. */
export default class ModuleBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) { console.error(`[${this.props.name}]`, error) }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="rack-module" style={{ padding: 12, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-secondary)' }}>
        <div style={{ color: 'var(--warn)', marginBottom: 4 }}>{this.props.name} stopped working</div>
        <div style={{ color: 'var(--text-dim)', marginBottom: 8, wordBreak: 'break-word' }}>{error.message}</div>
        <button className="rack-tool-btn" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    )
  }
}
