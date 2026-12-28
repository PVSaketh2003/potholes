import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../api.js'
import { Problem, Skeleton, useNear, useToast } from '../ui.jsx'

const ROLES = { admin: 'Admin', inspector: 'Inspector', viewer: 'Viewer' }

export default function People({ me }) {
  const qc = useQueryClient(), toast = useToast(), key = ['users']
  const list = useInfiniteQuery({ queryKey: key, initialPageParam: '', getNextPageParam: (p) => p.next || undefined, queryFn: ({ pageParam }) => api(`/users?cursor=${pageParam}`) })
  const more = useNear(() => !list.isFetchingNextPage && list.fetchNextPage(), list.hasNextPage)
  const change = useMutation({
    mutationFn: ({ id, role }) => api(`/users/${id}`, { method: 'PATCH', json: { role } }),
    onMutate: ({ id, role }) => { const before = qc.getQueryData(key); qc.setQueryData(key, (d) => ({ ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((u) => (u.id === id ? { ...u, role } : u)) })) })); return before },
    onError: (e, _, before) => { qc.setQueryData(key, before); toast(`Role not changed. ${e.message}`, 'bad') },
    onSuccess: (u) => toast(`${u.name} is now ${ROLES[u.role].toLowerCase()}`),
  })
  return (
    <main className="page narrow">
      <div className="head"><h1>People</h1></div>
      <p className="lead">Inspectors add footage and manage their own surveys. Viewers can read every survey. Admins can do everything.</p>
      {list.isError ? <Problem error={list.error} retry={list.refetch} /> : (
        <table className="table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead>
          <tbody>
            {list.isPending && Array.from({ length: 5 }, (_, i) => <tr key={i}><td><Skeleton width={120} height={16} /></td><td><Skeleton width={180} height={16} /></td><td><Skeleton width={90} height={32} /></td></tr>)}
            {list.data?.pages.flatMap((p) => p.items).map((u) => (
              <tr key={u.id}><td>{u.name}{u.id === me.id && ' (you)'}</td><td>{u.email}</td><td>
                <select value={u.role} disabled={u.id === me.id} aria-label={`Role of ${u.name}`} onChange={(e) => change.mutate({ id: u.id, role: e.target.value })}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td></tr>
            ))}
            {list.hasNextPage && <tr ref={more}><td colSpan="3"><Skeleton height={20} /></td></tr>}
          </tbody>
        </table>
      )}
    </main>
  )
}
