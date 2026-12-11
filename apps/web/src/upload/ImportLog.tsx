import {
  type FixedPosition,
  type ImportFile,
  parseLatLon,
  REJECT_REASONS,
  type RejectReason,
} from '@makemywd/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertDialog, Dialog } from 'radix-ui'
import { useId, useState } from 'react'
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

const fmtPos = (lat: number, lon: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`

/**
 * Position fixe (ADR-031) : pour un fichier enregistré sans bouger (chez soi), les mesures sont
 * replacées à cet endroit au lieu du point GPS, qui dérive souvent de 50 à 150 m en intérieur.
 */
function FixedPositionDialog({ file, onClose }: { file: ImportFile | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const inputId = useId()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (pos: FixedPosition) =>
      api(`/api/imports/${file?.id}/fixed-position`, {
        method: 'PUT',
        body: JSON.stringify(pos),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: importsQuery.queryKey })
      onClose()
    },
    onError: (e) => setError(e.message),
  })
  const submit = () => {
    const pos = parseLatLon(text)
    if (!pos) {
      setError('Format attendu : latitude, longitude (ex. 45.75000, 4.85000).')
      return
    }
    save.mutate(pos)
  }
  return (
    <Dialog.Root
      open={file !== null}
      onOpenChange={(open) => {
        if (open) return
        onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-bg/80" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 border border-line-strong bg-panel p-4"
          onOpenAutoFocus={() => {
            setText(
              file?.fixedLat != null && file.fixedLon != null
                ? fmtPos(file.fixedLat, file.fixedLon)
                : '',
            )
            setError(null)
          }}
        >
          <Dialog.Title className="font-medium">Position fixe de {file?.filename}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-fg-dim">
            Pour un fichier enregistré sans bouger, chez vous par exemple : en intérieur le GPS
            dérive souvent de 50 à 150 m. Toutes ses mesures sont replacées à cette position et les
            réseaux concernés recalculés. Sur la carte, survolez l’endroit et recopiez la valeur «
            curseur » de la légende.
          </Dialog.Description>
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <label htmlFor={inputId} className="text-xs text-fg-dim">
              Latitude, longitude
            </label>
            <input
              id={inputId}
              className="field num mt-1 w-full"
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setError(null)
              }}
              placeholder="45.75000, 4.85000"
              autoComplete="off"
              spellCheck={false}
            />
            {error && (
              <p role="alert" className="mt-2 text-sm text-danger">
                {error}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              {file?.fixedLat != null && (
                <button
                  type="button"
                  className="btn mr-auto"
                  disabled={save.isPending}
                  onClick={() => save.mutate(null)}
                >
                  Retirer la position fixe
                </button>
              )}
              <Dialog.Close className="btn">Annuler</Dialog.Close>
              <button type="submit" className="btn btn-primary" disabled={save.isPending}>
                Enregistrer et recalculer
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Œil ouvert (affiché sur la carte) ou barré (masqué). */
function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor">
      <path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8z" strokeWidth="1.2" />
      <circle cx="8" cy="8" r="2" strokeWidth="1.2" />
      {off && <path d="M2 14L14 2" strokeWidth="1.4" />}
    </svg>
  )
}

export function ImportLog({ files }: { files: ImportFile[] }) {
  const queryClient = useQueryClient()
  const [confirm, setConfirm] = useState<ImportFile | null>(null)
  const [fixing, setFixing] = useState<ImportFile | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const action = useMutation({
    mutationFn: ({ f, kind }: { f: ImportFile; kind: 'delete' | 'recalc' }) =>
      kind === 'delete'
        ? api(`/api/imports/${f.id}`, { method: 'DELETE' })
        : api(`/api/imports/${f.id}/recalc`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: importsQuery.queryKey }),
    onError: (e) => setActionError(e.message),
  })

  // Afficher / masquer sur la carte les réseaux de ce fichier (ADR-040) ; nouvelle version des
  // données côté serveur : les métadonnées de la carte sont relues (nouvelles URL de tuiles).
  const visibility = useMutation({
    mutationFn: ({ f, visible }: { f: ImportFile; visible: boolean }) =>
      api(`/api/imports/${f.id}/visibility`, { method: 'PUT', body: JSON.stringify({ visible }) }),
    onMutate: ({ f, visible }) =>
      queryClient.setQueryData<ImportFile[]>(importsQuery.queryKey, (list) =>
        list?.map((x) => (x.id === f.id ? { ...x, mapVisible: visible } : x)),
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: importsQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: ['map', 'meta'] })
    },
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
              <th className="w-9 py-1.5 pl-2 font-normal">
                <span className="sr-only">Sur la carte</span>
              </th>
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
                <tr
                  key={f.id}
                  className={`border-b border-line hover:bg-panel ${f.mapVisible ? '' : 'text-fg-dim'}`}
                >
                  <td className="py-1.5 pl-2">
                    <button
                      type="button"
                      aria-pressed={!f.mapVisible}
                      aria-label={
                        f.mapVisible
                          ? `Masquer ${f.filename} sur la carte`
                          : `Afficher ${f.filename} sur la carte`
                      }
                      title={f.mapVisible ? 'Affiché sur la carte' : 'Masqué sur la carte'}
                      disabled={f.status !== 'done' || visibility.isPending}
                      onClick={() => visibility.mutate({ f, visible: !f.mapVisible })}
                      className={`flex size-7 items-center justify-center hover:bg-raise disabled:opacity-40 ${f.mapVisible ? 'text-fg' : 'text-fg-faint'}`}
                    >
                      <EyeIcon off={!f.mapVisible} />
                    </button>
                  </td>
                  <td className="max-w-64 px-3 py-1.5">
                    <div className="truncate font-mono" title={f.filename}>
                      {f.filename}
                    </div>
                    <div className="num text-xs text-fg-faint">
                      {fmtBytes(f.bytes)}
                      {f.fixedLat != null && f.fixedLon != null && (
                        <span
                          className="ml-2 text-fg-dim"
                          title="Mesures replacées à cette position"
                        >
                          position fixe {fmtPos(f.fixedLat, f.fixedLon)}
                        </span>
                      )}
                    </div>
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
                        className="btn h-7 px-2 text-xs"
                        disabled={f.status !== 'done'}
                        onClick={() => setFixing(f)}
                      >
                        Position fixe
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

      <FixedPositionDialog file={fixing} onClose={() => setFixing(null)} />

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
