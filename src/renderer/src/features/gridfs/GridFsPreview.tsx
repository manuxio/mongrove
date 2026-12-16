import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toIpc } from '@shared/bson-serialize'
import { previewKind } from '@shared/gridfs/content-type'
import type { BucketRef, GridFsTextPreview } from '@shared/types/gridfs'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { GridFsError } from './GridFsError'
import type { GridFsFile } from './use-gridfs-files'

type Loaded<T> =
  { state: 'loading' } | { state: 'ready'; value: T } | { state: 'error'; error: ErrorInfo }

/** Loads `load()` for the current `key`; answers for an older key are dropped. */
function useLoaded<T>(key: string, load: () => Promise<T>): Loaded<T> {
  const [result, setResult] = useState<{ key: string; loaded: Loaded<T> } | null>(null)
  useEffect(() => {
    let cancelled = false
    load().then(
      (value) => {
        if (!cancelled) setResult({ key, loaded: { state: 'ready', value } })
      },
      (error: unknown) => {
        if (!cancelled) setResult({ key, loaded: { state: 'error', error: toErrorInfo(error) } })
      }
    )
    return () => {
      cancelled = true
    }
    // `key` identifies what `load` fetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return result?.key === key ? result.loaded : { state: 'loading' }
}

function Loading(): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  return (
    <p role="status" className="flex items-center gap-2 text-fg-muted">
      <SpinnerIcon className="size-3.5" />
      {t('preview.loading')}
    </p>
  )
}

interface GridFsPreviewProps {
  bucket: BucketRef
  file: GridFsFile
  /** Start playing at once (the list's play button). */
  autoPlay: boolean
}

/**
 * Preview of a file: image, audio or video player (streamed, with seeking), or the first
 * bytes as text (JSON pretty-printed). Other types have no preview.
 */
export function GridFsPreview({ bucket, file, autoPlay }: GridFsPreviewProps): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const kind = previewKind(file.contentType.type)
  if (kind === 'none') {
    return <p className="text-fg-muted">{t('preview.none')}</p>
  }
  if (kind === 'text') return <TextPreview bucket={bucket} file={file} />
  return <MediaPreview bucket={bucket} file={file} kind={kind} autoPlay={autoPlay} />
}

function MediaPreview({
  bucket,
  file,
  kind,
  autoPlay
}: {
  bucket: BucketRef
  file: GridFsFile
  kind: 'image' | 'audio' | 'video'
  autoPlay: boolean
}): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const [failed, setFailed] = useState<string | null>(null)
  const key = JSON.stringify([bucket.connectionId, bucket.database, bucket.bucket, file.key])
  const link = useLoaded(key, () =>
    window.api.gridfs.createLink({ ...bucket, fileId: toIpc(file.id), purpose: 'media' })
  )
  if (link.state === 'loading') return <Loading />
  if (link.state === 'error') return <GridFsError error={link.error} />
  const url = link.value.url
  const unplayable = failed === url && (
    <InlineStatus tone="warning" role="alert">
      {t(kind === 'image' ? 'preview.imageFailed' : 'preview.mediaFailed')}
    </InlineStatus>
  )
  if (kind === 'image') {
    return (
      <div className="flex flex-col gap-2">
        {unplayable}
        <img
          src={url}
          alt={t('preview.imageAlt', { name: file.filename })}
          onError={() => setFailed(url)}
          className="max-h-96 max-w-full self-start rounded-control border border-border bg-surface-muted object-contain"
        />
      </div>
    )
  }
  if (kind === 'audio') {
    return (
      <div className="flex flex-col gap-2">
        {unplayable}
        <audio
          key={url}
          src={url}
          controls
          autoPlay={autoPlay}
          preload="metadata"
          aria-label={t('preview.audioLabel', { name: file.filename })}
          onError={() => setFailed(url)}
          className="w-full"
        />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {unplayable}
      <video
        key={url}
        src={url}
        controls
        autoPlay={autoPlay}
        preload="metadata"
        aria-label={t('preview.videoLabel', { name: file.filename })}
        onError={() => setFailed(url)}
        className="max-h-96 w-full rounded-control bg-black"
      />
    </div>
  )
}

/** JSON is shown indented when it parses; anything else as it is. */
function displayText(preview: GridFsTextPreview, type: string | null): string {
  if (preview.truncated || type === null || !type.includes('json')) return preview.text
  try {
    return JSON.stringify(JSON.parse(preview.text), null, 2)
  } catch {
    return preview.text
  }
}

function TextPreview({ bucket, file }: { bucket: BucketRef; file: GridFsFile }): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const key = JSON.stringify([bucket.connectionId, bucket.database, bucket.bucket, file.key])
  const preview = useLoaded(key, () =>
    window.api.gridfs.previewText({ ...bucket, fileId: toIpc(file.id) })
  )
  if (preview.state === 'loading') return <Loading />
  if (preview.state === 'error') return <GridFsError error={preview.error} />
  if (preview.value.binary) return <p className="text-fg-muted">{t('preview.binary')}</p>
  return (
    <div className="flex min-h-0 flex-col gap-2">
      {preview.value.truncated && (
        <InlineStatus tone="neutral">{t('preview.truncated')}</InlineStatus>
      )}
      <pre
        tabIndex={0}
        aria-label={t('preview.textLabel', { name: file.filename })}
        className="max-h-96 overflow-auto rounded-control border border-border bg-surface-muted p-2 font-mono text-ui-sm whitespace-pre-wrap break-words select-text"
      >
        {displayText(preview.value, file.contentType.type)}
      </pre>
    </div>
  )
}
