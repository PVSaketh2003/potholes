import { Component, Suspense, lazy, useCallback, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import '@fontsource-variable/sofia-sans'
import '@fontsource-variable/sofia-sans-extra-condensed'
import './styles.css'
import { SAMPLE, getSession, onDevice } from './api.js'
import { touch, useIdle } from './idle.js'
import { connect, disconnect, useLive } from './live.js'
import { Link, go, usePath } from './router.jsx'
import { Empty, Skeleton, ToastProvider } from './ui.jsx'
import Credit from './parts/Credit.jsx'
import SignOut from './parts/SignOut.jsx'
import SignIn from './pages/SignIn.jsx'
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

function Shell({ user, children }) {
  const path = usePath()
  const nav = [['/', 'Home'], ['/surveys', 'Surveys'], ...(user.role === 'admin' ? [['/people', 'People'], ['/system', 'System']] : [])]
  return (
    <>
      <header className="top">
        <Link to="/" className="brand"><img src="/icon.svg" alt="" width="30" height="30" />Potholes</Link>
        <nav data-guide="navigation">{nav.map(([to, label]) => <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>{label}</Link>)}</nav>
        <div className="who"><span className="name">{user.name}{onDevice() ? <small className="plain">Videos stay on this device</small> : <small>{user.role}</small>}</span><SignOut /></div>
      </header>
      {children}
      <Credit />
    </>
  )
}

function App() {
  const session = useQuery({ queryKey: ['session'], queryFn: getSession, staleTime: Infinity }), user = session.data?.user, left = useIdle(user, session.data?.idle_seconds)
  return (
    <>
      <Page session={session} user={user} />
      {user && <Suspense fallback={null}><Guide user={user} enabled={session.data.assistant} /></Suspense>}
      {left > 0 && <div className="still" role="alertdialog" aria-label="Are you still there?"><p><b>Still there?</b> Signing you out in {left} s.</p><button className="btn" autoFocus onClick={touch}>Stay signed in</button></div>}
    </>
  )
}

function Page({ session, user }) {
  const path = usePath(), qc = useQueryClient(), device = session.data?.device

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
  if (session.isPending) return <main className="door wait" aria-busy="true" />
  if (!user) return <SignIn session={session} />
  if (path === '/') return <Welcome user={user} maxMb={session.data.max_upload_mb} />
  return (
    <Shell user={user}>
      <Suspense fallback={<main className="page"><Skeleton height={44} width={220} /><Skeleton height={320} /></main>}>
        {path === '/sample' ? <Survey key={SAMPLE} id={SAMPLE} user={user} /> : path === '/surveys' ? <Surveys user={user} maxMb={session.data.max_upload_mb} />
          : id ? <Survey key={id} id={id} user={user} />
            : path === '/people' && user.role === 'admin' ? <People me={user} />
              : path === '/system' && user.role === 'admin' ? <System />
                : <main className="page"><Empty title="There is no page here" action={<Link to="/surveys" className="btn">Go to surveys</Link>}>The address may be mistyped, or the survey was deleted.</Empty></main>}
      </Suspense>
    </Shell>
  )
}

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={client}><ToastProvider><Boundary><App /></Boundary></ToastProvider></QueryClientProvider>,
)
