import { type ImportFile, REJECT_REASONS, type RejectReason } from '@makemywd/shared'
import { fmtBytes, fmtInt } from '../format.ts'

export type LocalUpload = {
  key: string
  name: string
  size: number
  sent: number
  id?: number
  error?: string
}

const STEPS = ['Envoi', 'Analyse', 'Recalcul', 'Terminé'] as const
type Step = 0 | 1 | 2 | 3

type View = { step: Step; fill: number; state: 'active' | 'done' | 'error'; detail: string }

function view(u: LocalUpload, f: ImportFile | undefined): View {
  if (u.error) return { step: 0, fill: 1, state: 'error', detail: u.error }
  if (u.id === undefined) {
    const pct = u.size ? u.sent / u.size : 0
    return { step: 0, fill: pct, state: 'active', detail: `${Math.round(pct * 100)} % envoyé` }
  }
  if (!f) return { step: 1, fill: 0, state: 'active', detail: 'En attente du serveur' }
  const counts = `${fmtInt(f.rowsAccepted)} acceptées, ${fmtInt(f.rowsRejected)} rejetées`
  switch (f.status) {
    case 'queued':
      return { step: 1, fill: 0, state: 'active', detail: 'En file d’attente' }
    case 'parsing':
      return {
        step: 1,
        fill: f.progress,
        state: 'active',
        detail: `${fmtInt(f.rowsPerSec)} lignes/s, ${counts}`,
      }
    case 'recalc':
      return { step: 2, fill: 0.5, state: 'active', detail: `Recalcul des réseaux, ${counts}` }
    case 'done':
      return {
        step: 3,
        fill: 1,
        state: 'done',
        detail: `${counts}, ${fmtInt(f.newNetworks)} réseaux nouveaux, ${fmtInt(f.updatedNetworks)} mis à jour`,
      }
    case 'error':
      return { step: 1, fill: 1, state: 'error', detail: f.error ?? 'Erreur' }
    case 'deleting':
      return { step: 3, fill: 1, state: 'done', detail: 'Suppression en cours' }
  }
}

export function UploadCard({ upload, file }: { upload: LocalUpload; file?: ImportFile }) {
  const v = view(upload, file)
  const rejects = Object.entries(file?.rejectsByReason ?? {}) as [RejectReason, number][]
  return (
    <li className="border border-line bg-panel" aria-label={upload.name} data-state={v.state}>
      <div className="flex items-baseline gap-3 px-3 pt-2">
        <span className="truncate font-mono text-sm">{upload.name}</span>
        <span className="num shrink-0 text-xs text-fg-faint">{fmtBytes(upload.size)}</span>
        <span
          className={`ml-auto shrink-0 text-xs ${
            v.state === 'error' ? 'text-danger' : v.state === 'done' ? 'text-ok' : 'text-accent-fg'
          }`}
        >
          {v.state === 'error' ? 'Erreur' : STEPS[v.step]}
        </span>
      </div>
      <ol className="mt-2 grid grid-cols-4 gap-px px-3" aria-label="Progression">
        {STEPS.map((label, i) => {
          const fill = i < v.step ? 1 : i === v.step ? v.fill : 0
          const color =
            v.state === 'error' && i === v.step
              ? 'bg-danger'
              : v.state === 'done' || i < v.step
                ? 'bg-ok'
                : 'bg-accent'
          return (
            <li key={label} className="min-w-0">
              <div
                className="h-1 bg-raise"
                role="progressbar"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(fill * 100)}
              >
                <div className={`h-full ${color}`} style={{ width: `${fill * 100}%` }} />
              </div>
              <span
                className={`mt-1 block text-xs ${i <= v.step ? 'text-fg-dim' : 'text-fg-faint'}`}
              >
                {label}
              </span>
            </li>
          )
        })}
      </ol>
      <p
        className={`num px-3 pt-1 pb-2 text-xs ${v.state === 'error' ? 'text-danger' : 'text-fg-dim'}`}
        role={v.state === 'error' ? 'alert' : undefined}
      >
        {v.detail}
      </p>
      {v.state === 'done' && rejects.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 border-t border-line px-3 py-1.5 text-xs text-fg-dim">
          {rejects.map(([reason, n]) => (
            <li key={reason}>
              {REJECT_REASONS[reason]} <span className="num text-fg">{fmtInt(n)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
