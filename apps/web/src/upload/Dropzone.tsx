import { type DragEvent, useId, useRef, useState } from 'react'

const ACCEPT = /\.(csv|csv\.gz|gz)$/i

export function Dropzone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [refused, setRefused] = useState<string[]>([])
  const hintId = useId()

  function take(list: FileList | null) {
    const files = Array.from(list ?? [])
    setRefused(files.filter((f) => !ACCEPT.test(f.name)).map((f) => f.name))
    const ok = files.filter((f) => ACCEPT.test(f.name))
    if (ok.length) onFiles(ok)
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setOver(false)
    take(e.dataTransfer.files)
  }

  return (
    <section
      aria-label="Déposer des fichiers"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`flex flex-col items-start gap-2 border border-dashed px-4 py-5 ${
        over ? 'border-accent bg-raise' : 'border-line-strong bg-panel'
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>
          Choisir des fichiers
        </button>
        <span id={hintId} className="text-sm text-fg-dim">
          ou glisse-les ici. CSV WiGLE (.csv ou .csv.gz), plusieurs à la fois.
        </span>
      </div>
      <input
        ref={input}
        type="file"
        multiple
        accept=".csv,.gz,.csv.gz"
        className="sr-only"
        aria-describedby={hintId}
        data-testid="file-input"
        onChange={(e) => {
          take(e.target.files)
          e.target.value = ''
        }}
      />
      {refused.length > 0 && (
        <p role="alert" className="text-sm text-danger">
          Ignoré{refused.length > 1 ? 's' : ''} (extension .csv ou .csv.gz attendue) :{' '}
          {refused.join(', ')}
        </p>
      )}
    </section>
  )
}
