import type { ImportEvent, ImportFile } from '@makemywd/shared'
import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '../api.ts'

export const importsQuery = queryOptions({
  queryKey: ['imports'],
  queryFn: () => api<ImportFile[]>('/api/imports'),
})

/**
 * Abonnement SSE à la progression des imports : met à jour le journal en cache à chaque
 * événement, et le recharge quand un fichier se termine ou disparaît.
 */
export function useImportEvents() {
  const queryClient = useQueryClient()
  useEffect(() => {
    const source = new EventSource('/api/imports/events')
    source.addEventListener('import', (msg) => {
      const e = JSON.parse((msg as MessageEvent<string>).data) as ImportEvent
      queryClient.setQueryData<ImportFile[]>(importsQuery.queryKey, (list) =>
        e.deleted
          ? list?.filter((f) => f.id !== e.id)
          : list?.map((f) => (f.id === e.id ? { ...f, ...e } : f)),
      )
      if (e.deleted || e.status === 'done' || e.status === 'error') {
        void queryClient.invalidateQueries({ queryKey: importsQuery.queryKey })
      }
    })
    // Reconnexion : EventSource se reconnecte seul ; on resynchronise le journal.
    source.addEventListener('ready', () => {
      void queryClient.invalidateQueries({ queryKey: importsQuery.queryKey })
    })
    return () => source.close()
  }, [queryClient])
}

export type UploadResult = { id: number } | { error: string }

/** Envoi en corps brut (ADR-005) via XHR pour connaître le % réellement envoyé. */
export function uploadFile(
  file: File,
  onProgress: (sent: number, total: number) => void,
): Promise<UploadResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', `/api/uploads?name=${encodeURIComponent(file.name)}`)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : file.size)
    xhr.onload = () => {
      let body: { id?: number; error?: string } = {}
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        // réponse non JSON
      }
      if (xhr.status === 201 && body.id) resolve({ id: body.id })
      else resolve({ error: body.error ?? `Échec de l’envoi (HTTP ${xhr.status})` })
    }
    xhr.onerror = () => resolve({ error: 'Envoi interrompu : API injoignable.' })
    xhr.send(file)
  })
}
