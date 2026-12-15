import { useMemo } from 'react'
import { diffDocuments } from '@shared/documents/diff'
import { isPlainObject } from '../results/bson-types'
import {
  documentKey,
  findPending,
  markedPaths,
  type DocumentRecord,
  type PendingDocument,
  type PendingState
} from './pending-changes'

export interface PageDocuments {
  /** Documents as read. */
  read: readonly unknown[]
  /** Key of each document (`documentKey`). */
  keys: readonly string[]
  /** Documents as shown: the pending version when there is one. */
  shown: readonly unknown[]
  /** Pending entry of each document, or undefined. */
  pending: readonly (PendingDocument | undefined)[]
  /** Changed paths of each pending document (markers). */
  markers: readonly (ReadonlySet<string> | undefined)[]
}

/** The page's documents with the tab's pending changes applied. */
export function usePageDocuments(
  documents: readonly unknown[],
  pendingState: PendingState
): PageDocuments {
  const keys = useMemo(() => documents.map((d, i) => documentKey(d, i)), [documents])
  return useMemo(() => {
    const pending = keys.map((key) => findPending(pendingState, key))
    return {
      read: documents,
      keys,
      shown: documents.map((d, i) => pending[i]?.edited ?? d),
      pending,
      markers: pending.map((p) =>
        p ? markedPaths(diffDocuments(p.original, p.edited)) : undefined
      )
    }
  }, [documents, keys, pendingState])
}

/** The document at `index` as read, when it is a document. */
export function readDocument(page: PageDocuments, index: number): DocumentRecord | null {
  const document = page.read[index]
  return isPlainObject(document) ? document : null
}

/** The document at `index` as shown (with its pending changes). */
export function shownDocument(page: PageDocuments, index: number): DocumentRecord | null {
  const document = page.shown[index]
  return isPlainObject(document) ? document : null
}

/** The original (guard) of the document at `index`: the pending one's, else as read. */
export function originalDocument(page: PageDocuments, index: number): DocumentRecord | null {
  return page.pending[index]?.original ?? readDocument(page, index)
}
