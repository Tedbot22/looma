import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { errorMessage } from '../../api/db'
import { fetchStaff, setStaffRole } from '../../api/adminOps'
import { ROLE_LABEL, type StaffRole } from '../../lib/roles'
import { useAuth } from '../../context/AuthContext'

const ROLES = Object.keys(ROLE_LABEL) as StaffRole[]

function problem(e: unknown): string {
  const m = errorMessage(e)
  if (m.includes('NO_SUCH_USER')) return 'No account with that email. They need to sign up on the store first.'
  if (m.includes('CANNOT_CHANGE_SELF')) return "You can't change your own role."
  if (m.includes('NOT_OWNER')) return 'Only an owner can do this.'
  return m
}

// Admin, then Staff (owner only): give someone access to the admin area with a limited role.
export default function AdminStaff() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['admin-staff'], queryFn: fetchStaff })
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<StaffRole>('packer')

  const change = useMutation({
    mutationFn: (v: { email: string; role: StaffRole | null }) => setStaffRole(v.email, v.role),
    onSuccess: () => {
      toast.success('Saved')
      setEmail('')
      void queryClient.invalidateQueries({ queryKey: ['admin-staff'] })
    },
    onError: (e) => toast.error(problem(e)),
  })

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Staff</h1>
      <p className="mb-4 text-sm text-gray-500">People here can open the admin area. Each role sees only the pages it needs. The person must already have an account on the store.</p>

      <div className="mb-6 flex flex-wrap gap-2 rounded-xl border border-gray-200 bg-white p-4">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="their@email.com" className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none focus:border-brand" />
        <select value={role} onChange={(e) => setRole(e.target.value as StaffRole)} className="rounded-lg border border-gray-200 px-3 py-2.5 text-sm">
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <button type="button" disabled={!email.trim() || change.isPending} onClick={() => change.mutate({ email: email.trim(), role })} className="rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
          Add
        </button>
      </div>

      {isLoading && <p className="text-gray-400">Loading…</p>}
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
        {data?.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="min-w-0">
              <span className="block truncate font-medium">{m.full_name ?? m.email}</span>
              <span className="text-xs text-gray-500">{m.email}</span>
            </span>
            {m.id === user?.id ? (
              <span className="text-xs text-gray-500">You ({m.staff_role})</span>
            ) : (
              <span className="flex items-center gap-2">
                <select value={m.staff_role} onChange={(e) => change.mutate({ email: m.email, role: e.target.value as StaffRole })} className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={() => window.confirm(`Remove ${m.email} from staff?`) && change.mutate({ email: m.email, role: null })} className="text-xs font-medium text-red-600 hover:underline">
                  Remove
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
