import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Dropzone } from '../upload/Dropzone.tsx'
import { ImportLog } from '../upload/ImportLog.tsx'
import { importsQuery, uploadFile, useImportEvents } from '../upload/imports.ts'
import { type LocalUpload, UploadCard } from '../upload/UploadCard.tsx'

let seq = 0

export function UploadPage() {
  useImportEvents()
  const imports = useQuery(importsQuery)
  const [uploads, setUploads] = useState<LocalUpload[]>([])
  const byId = new Map((imports.data ?? []).map((f) => [f.id, f]))

  const patch = (key: string, p: Partial<LocalUpload>) =>
    setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...p } : u)))

  function start(files: File[]) {
    const fresh = files.map((file) => ({
      key: `u${++seq}`,
      name: file.name,
      size: file.size,
      sent: 0,
      file,
    }))
    setUploads((list) => [...fresh.map(({ file: _f, ...u }) => u), ...list])
    // Tous les envois partent en parallèle, chacun avec sa barre.
    for (const { key, file } of fresh) {
      void uploadFile(file, (sent) => patch(key, { sent })).then((r) => {
        patch(key, 'id' in r ? { id: r.id, sent: file.size } : { error: r.error })
        if ('id' in r) void imports.refetch()
      })
    }
  }

  const finished = uploads.filter((u) => {
    const f = u.id !== undefined ? byId.get(u.id) : undefined
    return u.error || f?.status === 'done' || f?.status === 'error'
  })

  return (
    <div className="mx-auto flex w-full max-w-[90rem] flex-col gap-4 p-4">
      <h1 className="sr-only">Import</h1>
      <Dropzone onFiles={start} />

      {uploads.length > 0 && (
        <section aria-labelledby="uploads-title">
          <div className="mb-2 flex items-center">
            <h2 id="uploads-title" className="text-sm text-fg-dim">
              Envois en cours
            </h2>
            {finished.length > 0 && (
              <button
                type="button"
                className="ml-auto text-xs text-fg-dim hover:text-fg"
                onClick={() => setUploads((list) => list.filter((u) => !finished.includes(u)))}
              >
                Masquer les terminés
              </button>
            )}
          </div>
          <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {uploads.map((u) => (
              <UploadCard
                key={u.key}
                upload={u}
                file={u.id !== undefined ? byId.get(u.id) : undefined}
              />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="log-title" className="border border-line bg-bg">
        <h2 id="log-title" className="border-b border-line bg-panel px-3 py-2 text-sm">
          Journal des imports
          <span className="num ml-2 text-fg-faint">{imports.data?.length ?? ''}</span>
        </h2>
        {imports.isError ? (
          <p role="alert" className="px-3 py-4 text-sm text-danger">
            Journal indisponible : {imports.error.message}
          </p>
        ) : (
          <ImportLog files={imports.data ?? []} />
        )}
      </section>
    </div>
  )
}
