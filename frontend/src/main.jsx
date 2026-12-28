import { Component, Suspense, lazy, useCallback, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import '@fontsource-variable/sofia-sans'
import '@fontsource-variable/sofia-sans-extra-condensed'
import './styles.css'
import { SAMPLE, api, getSession } from './api.js'
import { connect, disconnect, useLive } from './live.js'
import { Link, go, usePath } from './router.jsx'
import { Empty, Skeleton, ToastProvider, useToast } from './ui.jsx'
import Credit from './parts/Credit.jsx'
import Welcome from './pages/Welcome.jsx'
import Surveys from './pages/Surveys.jsx'
import Survey from './pages/Survey.jsx'

const People = lazy(() => import('./pages/People.jsx'))
const Guide = lazy(() => import('./parts/Guide.jsx'))
const System = lazy(() => import('./pages/System.jsx'))

const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 30000, refetchOnWindowFocus: false, retry: (n, e) => n < 2 && (e.status === 0 || e.status >= 500) } },
})

class Boundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) { return { error } }
  render() {
    if (!this.state.error) return this.props.children
    return <main className="page"><Empty title="This page stopped working" action={<button className="btn" onClick={() => location.reload()}>Reload</button>}>Reloading usually fixes it. Your surveys are safe.</Empty></main>
  }
}

function Shell({ user, device, children }) {
  const path = usePath(), qc = useQueryClient(), toast = useToast()
  const leave = async () => {
    try { await api('/logout', { method: 'POST' }) } catch (e) { return toast(`You are still signed in. ${e.message}`, 'bad') }
    disconnect(); go('/')
    qc.setQueryData(['session'], (d) => ({ ...d, user: null }))
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
  }
  const nav = [[device ? '/surveys' : '/', 'Surveys'], ...(user?.role === 'admin' ? [['/people', 'People'], ['/system', 'System']] : [])]
  return (
    <>
      <header className="top">
        <Link to="/" className="brand"><img src="/icon.svg" alt="" width="30" height="30" />Potholes</Link>
        {user && <nav data-guide="navigation">{nav.map(([to, label]) => <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>{label}</Link>)}</nav>}
        <div className="who">
          {device ? <span className="name here">On this device<small>Your videos stay in this browser</small></span> : user ? <><span className="name">{user.name}<small>{user.role}</small></span><button className="btn quiet" data-guide="sign_out" onClick={leave}>Sign out</button></>
            : <Link to="/#signin" className="btn">Sign in</Link>}
        </div>
      </header>
      {children}
      <Credit />
    </>
  )
}

function App() {
  const session = useQuery({ queryKey: ['session'], queryFn: getSession, staleTime: Infinity })
  return (
    <>
      <Page session={session} />
      {!session.isPending && <Suspense fallback={null}><Guide user={session.data?.user} device={session.data?.device} offline={session.isError} enabled={session.data?.assistant} /></Suspense>}
    </>
  )
}

function Page({ session }) {
  const path = usePath(), qc = useQueryClient(), device = session.data?.device, user = session.data?.user || (device && path !== '/' ? session.data.me : null)

  useEffect(() => { if (user && !device) { connect(); return disconnect } }, [user?.id])
  useEffect(() => { scrollTo(0, 0) }, [user?.id])
  useLive(useCallback((m) => {
    if (m.event === 'progress') {
      const patch = (s) => (s.id === m.id ? { ...s, status: 'running', progress: m.progress, stage: m.stage, found: m.found } : s)
      qc.setQueryData(['survey', m.id], (s) => s && patch(s))
      qc.setQueriesData({ queryKey: ['surveys'] }, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map(patch) })) })
    } else if (m.event === 'changed' || m.event === 'deleted') {
      qc.invalidateQueries({ queryKey: ['surveys'] })
      if (m.event === 'changed') { qc.invalidateQueries({ queryKey: ['survey', m.id] }); qc.invalidateQueries({ queryKey: ['potholes', m.id] }) }
    } else if (m.event === 'pothole') {
      qc.setQueriesData({ queryKey: ['potholes', m.id] }, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((h) => (h.number === m.number ? { ...h, state: m.state } : h)) })) })
    } else if (m.event === 'reconnected') qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
  }, [qc]))

  const id = path.match(/^\/surveys\/([0-9a-f-]{36})$/)?.[1]
  if (path === '/sample') return <Shell user={user} device={device}><Survey key={SAMPLE} id={SAMPLE} /></Shell>
  if (session.isPending) return <><header className="top"><span className="brand"><img src="/icon.svg" alt="" width="30" height="30" />Potholes</span></header><main className="page"><Skeleton height={44} width={260} /><div className="grid"><Skeleton height={330} /><Skeleton height={330} /><Skeleton height={330} /></div></main></>
  if (!user) return <Welcome offline={session.isError} device={device} maxMb={session.data?.max_upload_mb} />
  return (
    <Shell user={user} device={device}>
      <Suspense fallback={<main className="page"><Skeleton height={44} width={220} /><Skeleton height={320} /></main>}>
        {path === '/' || (device && path === '/surveys') ? <Surveys user={user} maxMb={session.data.max_upload_mb} />
          : id ? <Survey key={id} id={id} user={user} />
            : path === '/people' && user.role === 'admin' ? <People me={user} />
              : path === '/system' && user.role === 'admin' ? <System />
                : <main className="page"><Empty title="There is no page here" action={<Link to="/" className="btn">Go to surveys</Link>}>The address may be mistyped, or the survey was deleted.</Empty></main>}
      </Suspense>
    </Shell>
  )
}

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={client}><ToastProvider><Boundary><App /></Boundary></ToastProvider></QueryClientProvider>,
)
