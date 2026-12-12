// Steadies the classifier's guesses over time. One second of audio can look like almost anything (an FT8 signal pauses
// every 15 s, a voice stops between words), so the guess shown is built from the last several seconds and only changes
// hands when another one is clearly ahead. Pure (no DOM), so the offline test uses it too.

import type { Guess, Kind } from './classify.ts'

const ALPHA = 0.25      // about the last four seconds count
const MARGIN = 0.1      // how far ahead a newcomer must be to take the lead

export class GuessSmoother {
  private score = new Map<Kind, number>()
  private last = new Map<Kind, Guess>()
  private leader: Kind | null = null

  reset() { this.score.clear(); this.last.clear(); this.leader = null }

  update(guesses: Guess[]): Guess[] {
    const seen = new Set<Kind>()
    for (const g of guesses) {
      seen.add(g.kind); this.last.set(g.kind, g)
      this.score.set(g.kind, (this.score.get(g.kind) ?? 0) * (1 - ALPHA) + g.score * ALPHA)
    }
    for (const [k, v] of this.score) if (!seen.has(k)) this.score.set(k, v * (1 - ALPHA))
    const ranked = [...this.score.entries()].filter(([, v]) => v > 0.12).sort((a, b) => b[1] - a[1])
    if (ranked.length === 0) { this.leader = null; return guesses }
    // The current leader stays in front unless someone else is clearly better.
    const cur = this.leader && ranked.find(([k]) => k === this.leader)
    if (cur && ranked[0][0] !== this.leader && ranked[0][1] < cur[1] + MARGIN) {
      ranked.splice(ranked.indexOf(cur), 1); ranked.unshift(cur)
    }
    this.leader = ranked[0][0]
    return ranked.slice(0, 4).map(([k, v]) => ({ ...this.last.get(k)!, score: Math.min(1, v) }))
  }
}
