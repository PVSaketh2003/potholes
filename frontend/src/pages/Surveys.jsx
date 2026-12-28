import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api, fileUrl, onDevice, upload } from '../api.js'
import { useOffer } from '../guide.js'
import { useAwake } from '../idle.js'
import { VIDEOS, claim, problemWith } from '../files.js'
import { Link, go } from '../router.jsx'
import { Condition, Counts, Empty, Problem, Skeleton, useDebounced, useNear, useToast } from '../ui.jsx'

const FILTERS = [['', 'All'], ['done', 'Finished'], ['active', 'In progress'], ['error', 'Failed']]
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function Card({ s, canDelete, onDelete }) {
  const busy = s.status === 'queued' || s.status === 'running' || s.local
  const inner = (
    <>
      <span className="poster" style={{ viewTransitionName: s.local ? undefined : `v-${s.id}` }}>
        {s.status === 'done' ? <img src={fileUrl(s.id, 'poster.webp')} alt="" loading="lazy" width="480" height="270" />
          : <span className={`working ${s.status}`}>{s.status === 'error' ? 'Scan failed' : s.local ? onDevice() ? 'Opening' : `Uploading ${Math.round(s.progress * 100)}%` : s.status === 'queued' ? 'In the queue' : `${Math.round(s.progress * 100)}%`}</span>}
        {busy && <i className="bar" style={{ transform: `scaleX(${s.progress})` }} />}
      </span>
      <span className="band">{s.strip_tiles > 0 && <img src={fileUrl(s.id, 'strip/0.webp')} alt="" loading="lazy" />}</span>
      <span className="info">
        <b>{s.name}</b>
        {s.status === 'done' ? <><Condition score={s.score} /><span className="foot"><Counts counts={s.counts} /><span className="muted">{day(s.created)}</span></span></>
          : <><span className="muted two">{s.error || s.stage}</span><span className="foot"><span className="muted">{day(s.created)}</span></span></>}
      </span>
    </>
  )
  return (
    <li className="survey">
      {s.local ? <span className="open">{inner}</span> : <Link to={`/surveys/${s.id}`} className="open">{inner}</Link>}
      {canDelete && !s.local && <button className="bin" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => onDelete(s)}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11M9 9v5M11 9v5" fill="none" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>}
    </li>
  )
}

const CardSkeleton = () => (
  <li className="survey"><span className="open"><span className="poster"><Skeleton className="cover" /></span><span className="band" /><span className="info"><Skeleton width="65%" height={18} /><Skeleton width="85%" height={14} /><Skeleton width="50%" height={14} /></span></span></li>
)

function DeleteDialog({ survey, onClose, onConfirm }) {
  const ref = useRef()
  useEffect(() => { if (survey) ref.current.showModal(); else ref.current.close() }, [survey])
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <h2>Delete this survey?</h2>
      <p><b>{survey?.name}</b>, its video and its potholes will be removed for good.</p>
      <div className="row end"><button className="btn quiet" onClick={onClose}>Keep it</button><button className="btn danger" onClick={() => onConfirm(survey)}>Delete</button></div>
    </dialog>
  )
}

export default function Surveys({ user, maxMb }) {
  const [text, setText] = useState(''), [status, setStatus] = useState(''), [over, setOver] = useState(false), [doomed, setDoomed] = useState(null)
  const [sending, setSending] = useState([]) // uploads shown before the server has them
  const q = useDebounced(text.trim()), qc = useQueryClient(), toast = useToast(), picker = useRef(), here = useRef(true)
  const canAdd = user.role !== 'viewer'
  useAwake(sending.length > 0)

  const list = useInfiniteQuery({
    queryKey: ['surveys', q, status], initialPageParam: '', getNextPageParam: (p) => p.next || undefined,
    queryFn: ({ pageParam, signal }) => api(`/surveys?q=${encodeURIComponent(q)}&status=${status}&cursor=${encodeURIComponent(pageParam)}`, { signal }),
    placeholderData: (old) => old,
  })
  const more = useNear(() => list.hasNextPage && !list.isFetchingNextPage && list.fetchNextPage(), list.hasNextPage)

  const add = async (fields, name, watch) => {
    const key = crypto.randomUUID()
    const draft = { id: key, local: true, name, status: 'queued', stage: onDevice() ? 'Opening your video' : 'Sending your footage', progress: 0, created: new Date().toISOString() }
    setSending((l) => [draft, ...l])
    try {
      const made = await upload(fields, (progress) => setSending((l) => l.map((s) => (s.id === key ? { ...s, progress } : s))))
      await qc.invalidateQueries({ queryKey: ['surveys'] })
      if (watch && here.current) go(`/surveys/${made.id}`) // the scan draws its findings there as it works
    } catch (e) { toast(e.message, 'bad') }
    setSending((l) => l.filter((s) => s.id !== key))
  }
  const addFiles = (files) => {
    for (const f of files) {
      const wrong = problemWith(f, maxMb)
      if (wrong) toast(wrong, 'bad')
      else add({ video: f }, f.name.replace(/\.[^.]+$/, ''), files.length === 1)
    }
  }
  useEffect(() => { here.current = true; if (canAdd) addFiles(claim()); return () => { here.current = false } }, []) // a video picked before signing in

  // Remove the card immediately; bring it back if the server refuses.
  const remove = useMutation({
    mutationFn: (s) => api(`/surveys/${s.id}`, { method: 'DELETE' }),
    onMutate: async (s) => {
      setDoomed(null)
      await qc.cancelQueries({ queryKey: ['surveys'] })
      const before = qc.getQueriesData({ queryKey: ['surveys'] })
      qc.setQueriesData({ queryKey: ['surveys'] }, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.filter((x) => x.id !== s.id) })) })
      return before
    },
    onError: (e, s, before) => { before.forEach(([k, v]) => qc.setQueryData(k, v)); toast(`${s.name} was not deleted. ${e.message}`, 'bad') },
    onSuccess: (_, s) => toast(`${s.name} deleted`),
  })

  const items = [...(status || q ? [] : sending), ...(list.data?.pages.flatMap((p) => p.items) || [])]
  useOffer({
    describe: () => ({ search: text, filter: status || 'all', cards_on_screen: items.slice(0, 12).map((s) => s.name), can_upload: canAdd }),
    actions: { search_surveys: (a) => { if (a.text != null) setText(String(a.text).slice(0, 80)); if (a.status) setStatus(a.status === 'all' ? '' : a.status) } },
  })
  return (
    <main className={`page ${over ? 'over' : ''}`}
      onDragOver={(e) => { if (canAdd && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false) }}
      onDrop={(e) => { if (canAdd) { e.preventDefault(); setOver(false); addFiles([...e.dataTransfer.files]) } }}>
      <div className="head">
        <h1>Surveys</h1>
      </div>
      {canAdd && <section className="bay" data-guide="upload">
        <div><h2>Upload a video</h2><p>Drop it here or choose a file. The scan starts by itself, and you can watch it find each pothole. {onDevice() ? 'It runs in this browser, so your video never leaves your device.' : `Up to ${maxMb} MB.`}</p></div>
        <div className="row"><button className="btn big" onClick={() => picker.current.click()}>Choose a video</button><button className="btn big quiet" data-guide="sample" onClick={() => add({ sample: '1' }, 'Sample road', true)}>Use the sample</button></div>
        <input ref={picker} type="file" accept={VIDEOS} multiple hidden onChange={(e) => { const files = [...e.target.files]; e.target.value = ''; addFiles(files) }} />
      </section>}
      <div className="tools">
        <input type="search" data-guide="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by name" aria-label="Search surveys by name" maxLength="80" />
        <div className="chips" data-guide="filters" role="group" aria-label="Filter by status">{FILTERS.map(([k, label]) => <button key={k} aria-pressed={status === k} onClick={() => setStatus(k)}>{label}</button>)}</div>
      </div>
      {list.isError && !items.length ? <Problem error={list.error} retry={list.refetch} />
        : list.isPending ? <ul className="grid">{Array.from({ length: 6 }, (_, i) => <CardSkeleton key={i} />)}</ul>
          : items.length ? (
            <ul data-guide="surveys" className={`grid ${list.isPlaceholderData ? 'stale' : ''}`}>
              {items.map((s) => <Card key={s.id} s={s} canDelete={user.role === 'admin' || (canAdd && s.owner?.id === user.id)} onDelete={setDoomed} />)}
              {list.hasNextPage && <><li ref={more} className="sentinel" /><CardSkeleton /><CardSkeleton /></>}
            </ul>
          ) : q || status ? <Empty title="No surveys match" action={<button className="btn quiet" onClick={() => { setText(''); setStatus('') }}>Clear search</button>}>Try a shorter name, or look through all surveys.</Empty>
            : canAdd ? <Empty title="No roads surveyed yet">Your videos appear here. Forward-facing footage in daylight works best.</Empty>
              : <Empty title="No roads surveyed yet">Surveys appear here once an inspector adds footage.</Empty>}
      {over && <div className="drop" aria-hidden="true"><b>Drop to scan this video</b></div>}
      <DeleteDialog survey={doomed} onClose={() => setDoomed(null)} onConfirm={(s) => remove.mutate(s)} />
    </main>
  )
}
