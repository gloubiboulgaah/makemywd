import { type ImportFile, REJECT_REASONS, type RejectReason } from '@makemywd/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertDialog } from 'radix-ui'
import { useState } from 'react'
import { api } from '../api.ts'
import { fmtBytes, fmtDate, fmtInt, fmtMs } from '../format.ts'
import { importsQuery } from './imports.ts'

const STATUS: Record<ImportFile['status'], string> = {
  queued: 'En file',
  parsing: 'Analyse',
  recalc: 'Recalcul',
  done: 'Importé',
  error: 'Erreur',
  deleting: 'Suppression',
}

function deviceLabel(f: ImportFile) {
  const d = f.device
  return [d.brand ?? d.device, d.release ?? d.appRelease].filter(Boolean).join(' ') || '–'
}

function Rejects({ f }: { f: ImportFile }) {
  const entries = Object.entries(f.rejectsByReason) as [RejectReason, number][]
  if (entries.length === 0) return <span className="text-fg-faint">0</span>
  return (
    <span title={entries.map(([r, n]) => `${REJECT_REASONS[r]} : ${n}`).join('\n')}>
      {fmtInt(f.rowsRejected)}
      <span className="ml-1 text-fg-faint">
        ({entries.map(([r, n]) => `${REJECT_REASONS[r].toLowerCase()} ${fmtInt(n)}`).join(', ')})
      </span>
    </span>
  )
}

export function ImportLog({ files }: { files: ImportFile[] }) {
  const queryClient = useQueryClient()
  const [confirm, setConfirm] = useState<ImportFile | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const action = useMutation({
    mutationFn: ({ f, kind }: { f: ImportFile; kind: 'delete' | 'recalc' }) =>
      kind === 'delete'
        ? api(`/api/imports/${f.id}`, { method: 'DELETE' })
        : api(`/api/imports/${f.id}/recalc`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: importsQuery.queryKey }),
    onError: (e) => setActionError(e.message),
  })

  if (files.length === 0) {
    return <p className="px-3 py-4 text-sm text-fg-dim">Aucun fichier importé.</p>
  }

  return (
    <>
      {actionError && (
        <p role="alert" className="px-3 py-2 text-sm text-danger">
          {actionError}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-fg-dim">
              <th className="px-3 py-1.5 font-normal">Fichier</th>
              <th className="px-3 py-1.5 font-normal">Appareil</th>
              <th className="px-3 py-1.5 font-normal">Importé le</th>
              <th className="px-3 py-1.5 text-right font-normal">Observations</th>
              <th className="px-3 py-1.5 text-right font-normal">Doublons</th>
              <th className="px-3 py-1.5 text-right font-normal">Réseaux nouveaux / mis à jour</th>
              <th className="px-3 py-1.5 font-normal">Rejets</th>
              <th className="px-3 py-1.5 text-right font-normal">Durée</th>
              <th className="px-3 py-1.5 font-normal">Statut</th>
              <th className="px-3 py-1.5 font-normal">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {files.map((f) => {
              const busy = f.status !== 'done' && f.status !== 'error'
              return (
                <tr key={f.id} className="border-b border-line hover:bg-panel">
                  <td className="max-w-64 px-3 py-1.5">
                    <div className="truncate font-mono" title={f.filename}>
                      {f.filename}
                    </div>
                    <div className="num text-xs text-fg-faint">{fmtBytes(f.bytes)}</div>
                  </td>
                  <td className="px-3 py-1.5 text-fg-dim">{deviceLabel(f)}</td>
                  <td className="num px-3 py-1.5 whitespace-nowrap text-fg-dim">
                    {fmtDate(f.uploadedAt)}
                  </td>
                  <td className="num px-3 py-1.5 text-right">{fmtInt(f.rowsAccepted)}</td>
                  <td className="num px-3 py-1.5 text-right text-fg-dim">
                    {fmtInt(f.rowsDuplicate)}
                  </td>
                  <td className="num px-3 py-1.5 text-right">
                    {fmtInt(f.newNetworks)} <span className="text-fg-faint">/</span>{' '}
                    {fmtInt(f.updatedNetworks)}
                  </td>
                  <td className="num px-3 py-1.5 text-xs">
                    <Rejects f={f} />
                  </td>
                  <td className="num px-3 py-1.5 text-right whitespace-nowrap text-fg-dim">
                    {fmtMs((f.parseMs ?? 0) + (f.recalcMs ?? 0) || null)}
                  </td>
                  <td
                    className={`px-3 py-1.5 whitespace-nowrap ${
                      f.status === 'error'
                        ? 'text-danger'
                        : f.status === 'done'
                          ? 'text-fg-dim'
                          : 'text-accent-fg'
                    }`}
                    title={f.error ?? undefined}
                  >
                    {STATUS[f.status]}
                  </td>
                  <td className="px-3 py-1.5">
                    <div className="flex justify-end gap-1 whitespace-nowrap">
                      {f.rowsRejected > 0 && (
                        <a
                          className="btn h-7 px-2 text-xs"
                          href={`/api/imports/${f.id}/rejects`}
                          download
                        >
                          Rapport
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn h-7 px-2 text-xs"
                        disabled={f.status !== 'done' || action.isPending}
                        onClick={() => action.mutate({ f, kind: 'recalc' })}
                      >
                        Recalculer
                      </button>
                      <button
                        type="button"
                        className="btn h-7 px-2 text-xs hover:border-danger hover:text-danger"
                        disabled={busy}
                        onClick={() => setConfirm(f)}
                      >
                        Supprimer
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <AlertDialog.Root open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-bg/80" />
          <AlertDialog.Content className="fixed top-1/2 left-1/2 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 border border-line-strong bg-panel p-4">
            <AlertDialog.Title className="font-medium">
              Supprimer {confirm?.filename} ?
            </AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-sm text-fg-dim">
              Ses {fmtInt(confirm?.rowsAccepted)} observations sont retirées et les réseaux
              concernés recalculés. Les observations aussi présentes dans un autre fichier sont
              conservées.
            </AlertDialog.Description>
            <div className="mt-4 flex justify-end gap-2">
              <AlertDialog.Cancel className="btn">Annuler</AlertDialog.Cancel>
              <AlertDialog.Action
                className="btn border-danger bg-danger text-bg hover:bg-danger/80"
                onClick={() => {
                  if (confirm) action.mutate({ f: confirm, kind: 'delete' })
                }}
              >
                Supprimer le fichier
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  )
}
