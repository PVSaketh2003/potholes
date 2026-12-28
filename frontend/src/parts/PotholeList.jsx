import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { SAMPLE, api, fileUrl, getPotholes } from '../api.js'
import { useOffer } from '../guide.js'
import { clock } from '../paint.js'
import { Dot, Problem, SEVERITY, Skeleton, useNear, useToast } from '../ui.jsx'

const STATES = { open: 'Open', reported: 'Reported', repaired: 'Repaired', dismissed: 'Not a pothole' }

export default function PotholeList({ survey, canEdit, focus, onPick }) {
  const [severity, setSeverity] = useState(''), qc = useQueryClient(), toast = useToast()
  const key = ['potholes', survey.id, severity]
  const list = useInfiniteQuery({
    queryKey: key, initialPageParam: '', getNextPageParam: (p) => p.next || undefined,
    queryFn: ({ pageParam }) => getPotholes(survey.id, { severity, cursor: pageParam }),
  })
  const more = useNear(() => list.hasNextPage && !list.isFetchingNextPage && list.fetchNextPage(), list.hasNextPage)

  // Show the new state at once; put the old one back if the server says no.
  const mark = useMutation({
    mutationFn: ({ number, state }) => api(`/surveys/${survey.id}/potholes/${number}`, { method: 'PATCH', json: { state } }),
    onMutate: async ({ number, state }) => {
      await qc.cancelQueries({ queryKey: ['potholes', survey.id] })
      const before = qc.getQueriesData({ queryKey: ['potholes', survey.id] })
      qc.setQueriesData({ queryKey: ['potholes', survey.id] }, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((h) => (h.number === number ? { ...h, state } : h)) })) })
      return before
    },
    onError: (e, _, before) => { before.forEach(([k, v]) => qc.setQueryData(k, v)); toast(`Not saved. ${e.message}`, 'bad') },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['survey', survey.id] }),
  })
  useEffect(() => { // move the list, never the page: the video must stay in view
    const li = document.getElementById(`hole-${focus}`), ul = li?.parentElement
    if (!li) return
    const a = li.getBoundingClientRect(), b = ul.getBoundingClientRect()
    if (a.top < b.top || a.bottom > b.bottom) ul.scrollTo({ top: ul.scrollTop + a.top - b.top - (b.height - a.height) / 2, behavior: 'smooth' })
  }, [focus])

  const items = list.data?.pages.flatMap((p) => p.items) || []
  const sizes = { all: '', large: 'high', medium: 'medium', small: 'low' }
  useOffer({
    describe: () => ({ size_filter: Object.keys(sizes).find((k) => sizes[k] === severity),
      ...(survey.id === SAMPLE && { potholes: items.map((p) => ({ number: p.number, size: SEVERITY[p.severity].toLowerCase(), closest_at_s: p.peak_t, share_of_view_pct: +(p.area * 100).toFixed(1) })) }) }),
    actions: { filter_potholes: ({ size }) => (size in sizes ? setSeverity(sizes[size]) : { error: 'there is no such size' }) },
  })
  return (
    <section className="holes" data-guide="pothole_list" aria-label="Potholes">
      <div className="chips" data-guide="size_filter" role="group" aria-label="Filter by size">
        <button aria-pressed={!severity} onClick={() => setSeverity('')}>All {survey.counts.total}</button>
        {Object.entries(SEVERITY).map(([s, label]) => <button key={s} aria-pressed={severity === s} onClick={() => setSeverity(s)}><Dot severity={s} />{label} {survey.counts[s]}</button>)}
      </div>
      <ul>
        {list.isPending && Array.from({ length: 8 }, (_, i) => <li key={i} className="hole"><Skeleton className="thumb" /><span className="lines"><Skeleton width="60%" height={15} /><Skeleton width="40%" height={12} /></span></li>)}
        {list.isError && <li><Problem error={list.error} retry={list.refetch} /></li>}
        {list.isSuccess && !items.length && <li className="none">{severity ? `No ${SEVERITY[severity].toLowerCase()} potholes on this road.` : 'No potholes found. This road is in good shape.'}</li>}
        {items.map((p) => (
          <li key={p.number} id={`hole-${p.number}`} className={`hole ${focus === p.number ? 'on' : ''} ${p.state}`}>
            <button className="pick" onClick={() => onPick(p.number, p.peak_t)}>
              <img className="thumb" src={fileUrl(survey.id, `thumbs/${p.number}.webp`)} alt="" loading="lazy" width="84" height="60" />
              <span className="lines">
                <b><Dot severity={p.severity} />Pothole {p.number}</b>
                <small>{SEVERITY[p.severity]}, seen at {clock(p.peak_t)}{!p.strip && ', only from a distance'}</small>
              </span>
            </button>
            {canEdit ? (
              <select value={p.state} aria-label={`State of pothole ${p.number}`} onChange={(e) => mark.mutate({ number: p.number, state: e.target.value })}>
                {Object.entries(STATES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            ) : survey.id !== SAMPLE && <span className="state">{STATES[p.state]}</span>}
          </li>
        ))}
        {list.hasNextPage && <li ref={more} className="hole"><Skeleton className="thumb" /><span className="lines"><Skeleton width="60%" height={15} /><Skeleton width="40%" height={12} /></span></li>}
      </ul>
    </section>
  )
}
