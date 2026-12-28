import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../api.js'
import { Problem, Skeleton } from '../ui.jsx'

const time = (s) => new Date(s * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const ms = (v) => (v == null ? 'None' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`)

function LatencyChart({ series }) {
  const [at, setAt] = useState(null)
  const W = 900, H = 240, L = 58, B = 26, T = 12, max = Math.max(...series.map((s) => s.p95 || 0), 50)
  const step = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000].find((s) => max / s <= 4) || 5000, top = Math.ceil(max / step) * step
  const x = (i) => L + (i / (series.length - 1)) * (W - L - 14), y = (v) => T + (1 - v / top) * (H - T - B)
  let d = '', pen = false
  series.forEach((s, i) => { if (s.p95 == null) pen = false; else { d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(s.p95).toFixed(1)}`; pen = true } })
  const s = at != null && series[at]
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="95th percentile response time per minute, last 30 minutes. The table below has the same numbers by route."
        onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(series.length - 1, Math.round((((e.clientX - b.left) / b.width) * W - L) / (W - L - 14) * (series.length - 1))))) }}
        onPointerLeave={() => setAt(null)}>
        {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => <g key={i}><line x1={L} x2={W - 14} y1={y(i * step)} y2={y(i * step)} className="gridline" /><text x={L - 8} y={y(i * step) + 4} textAnchor="end">{ms(i * step)}</text></g>)}
        {series.map((p, i) => i % 10 === 0 && <text key={i} x={x(i)} y={H - 6} textAnchor={i ? 'middle' : 'start'}>{time(p.minute)}</text>)}
        <path d={d} className="line" />
        {series.map((p, i) => p.p95 != null && series[i - 1]?.p95 == null && series[i + 1]?.p95 == null && <circle key={i} cx={x(i)} cy={y(p.p95)} r="4" className="mark" />)}
        {s && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="cross" />}
        {s?.p95 != null && <circle cx={x(at)} cy={y(s.p95)} r="5" className="mark" />}
      </svg>
      {s && <div className="tip" style={{ left: `${(x(at) / W) * 100}%`, transform: `translateX(${at > series.length / 2 ? '-108%' : '8%'})` }}>{s.requests ? <><b>{ms(s.p95)}</b><span>{time(s.minute)}, {s.requests} {s.requests === 1 ? 'request' : 'requests'}</span><span>Half were under {ms(s.p50)}</span></> : <><b>No requests</b><span>{time(s.minute)}</span></>}</div>}
    </div>
  )
}

const Fact = ({ label, value, bad }) => <div className={bad ? 'bad' : ''}><dt>{label}</dt><dd>{value}</dd></div>

export default function System() {
  const q = useQuery({ queryKey: ['ops'], queryFn: () => api('/ops'), refetchInterval: 15000, staleTime: 0 }), d = q.data
  if (q.isError) return <main className="page"><Problem error={q.error} retry={q.refetch} /></main>
  if (!d) return <main className="page"><div className="head"><h1>System</h1></div><Skeleton height={84} /><Skeleton height={300} /><Skeleton height={300} /></main>
  const open = Object.entries(d.breakers).filter(([, s]) => s !== 'closed').map(([n]) => n)
  const age = d.backup.last && (d.time - d.backup.last.time) / 3600
  return (
    <main className="page">
      <div className="head"><h1>System</h1></div>
      <dl className="facts-row">
        <Fact label="Scans waiting" value={d.queues.scan} />
        <Fact label="Other jobs waiting" value={d.queues.default} />
        <Fact label="Read replica" value={!d.replica.configured ? 'Not set up' : d.replica.lag == null ? 'Down, using primary' : `${d.replica.lag} s behind`} bad={d.replica.configured && d.replica.lag == null} />
        <Fact label="Circuit breakers" value={open.length ? `Open: ${open.join(', ')}` : 'All closed'} bad={open.length > 0} />
        <Fact label="Last backup" value={age == null ? 'None yet' : age < 1 ? 'Under an hour ago' : `${Math.round(age)} h ago`} bad={age == null || age > 26} />
      </dl>
      <section className="card">
        <h2>95th percentile response time</h2>
        <p className="muted">19 of every 20 requests were faster than this. Last 30 minutes, all servers.</p>
        <LatencyChart series={d.series} />
      </section>
      <section className="card">
        <h2>By route</h2>
        <div className="scroll"><table className="table"><thead><tr><th>Route</th><th className="num">Requests</th><th className="num">p50</th><th className="num">p95</th><th className="num">p99</th></tr></thead>
          <tbody>{d.routes.map((r) => <tr key={r.route}><td>{r.route}</td><td className="num">{r.requests.toLocaleString()}</td><td className="num">{ms(r.p50)}</td><td className="num">{ms(r.p95)}</td><td className="num">{ms(r.p99)}</td></tr>)}</tbody></table></div>
      </section>
    </main>
  )
}
