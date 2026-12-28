// What the road guide is told about a road. Totals and rankings are worked out here, because a language model miscounts long
// lists. The server's copy is in backend/surveys/assistant.py: describe(), facts() and list_surveys().
import { condition } from './paint.js'

const SIZE = { high: 'large', medium: 'medium', low: 'small' }
export const hole = (p) => ({ number: p.number, size: SIZE[p.severity], state: p.state || 'open', closest_at_s: +p.peak_t.toFixed(1), share_of_view_pct: +(p.area * 100).toFixed(1), confidence_pct: Math.round(p.confidence * 100), side: p.x < 0.4 ? 'left' : p.x > 0.6 ? 'right' : 'middle' })

export function facts(holes) {
  const real = holes.filter((h) => h.state !== 'dismissed'), many = (k, v) => real.filter((h) => h[k] === v).length, off = holes.length - real.length
  if (!real.length) return { total: 0, marked_not_a_pothole: off }
  const rank = (k) => [...real].sort((a, b) => a[k] - b[k]).map((h) => h.number), top = (k) => [...real].sort((a, b) => b[k] - a[k]).map((h) => h.number)
  return {
    total: real.length, large: many('size', 'large'), medium: many('size', 'medium'), small: many('size', 'small'),
    open: many('state', 'open'), reported: many('state', 'reported'), repaired: many('state', 'repaired'), marked_not_a_pothole: off,
    largest_first: top('share_of_view_pct').slice(0, 5), smallest: rank('share_of_view_pct')[0], met_first: rank('closest_at_s')[0], met_last: top('closest_at_s')[0],
    detector_most_sure_of: top('confidence_pct')[0], detector_least_sure_of: rank('confidence_pct')[0],
  }
}
export const summary = (s) => ({ survey_id: s.id, name: s.name, status: s.status, stage: s.stage, condition: s.score == null ? null : condition(s.score), problem: s.error || null, progress_pct: Math.round(s.progress * 100), score: s.score, potholes: s.counts.total, large: s.counts.high, medium: s.counts.medium, small: s.counts.low, seconds: Math.round(s.duration), added: s.created.slice(0, 10) })
export const road = (s, potholes) => { const holes = potholes.map(hole); return { ...summary(s), has_flat_road: s.strip_tiles > 0, facts: facts(holes), pothole_list: holes.slice(0, 150) } }
export function compare(surveys) {
  const done = surveys.filter((s) => s.status === 'done' && s.score != null), by = (f) => (done.length ? summary(done.reduce((a, b) => (f(b) > f(a) ? b : a))) : null)
  return { total: surveys.length, newest: surveys.slice(0, 25).map(summary), facts: { finished: done.length, potholes_in_all: done.reduce((n, s) => n + s.counts.total, 0), worst_condition: by((s) => -s.score), best_condition: by((s) => s.score), most_potholes: by((s) => s.counts.total) } }
}
