import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionInfo } from '@shared/types/explorer'
import type { QueryText } from '@shared/types/query'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { TextField } from '@renderer/components/ui/TextField'
import { Checkbox } from '../mcp/Checkbox'
import { useAdminErrorText } from '../database-admin/errors'
import { useKeyedLoad, type KeyedLoad } from './use-keyed-load'
import { toggleIn, type ExportDraft, type ExportInit, type ResultScope } from './export-model'

/** Collections and views of a database (system and GridFS collections left out). */
function useCollections(connectionId: string, database: string): KeyedLoad<CollectionInfo[]> {
  return useKeyedLoad(database === '' ? null : JSON.stringify([connectionId, database]), () =>
    window.api.explorer
      .databaseContents({ connectionId, database })
      .then((contents) => contents.collections)
  )
}

/** Step 1: what is exported. */
export function ExportSourceStep({
  init,
  draft,
  onChange
}: {
  init: ExportInit
  draft: ExportDraft
  onChange: (draft: ExportDraft) => void
}): React.JSX.Element {
  if (init.origin === 'tree') return <TreeSource init={init} draft={draft} onChange={onChange} />
  return <ResultSource init={init} draft={draft} onChange={onChange} />
}

function ResultSource({
  init,
  draft,
  onChange
}: {
  init: Exclude<ExportInit, { origin: 'tree' }>
  draft: ExportDraft
  onChange: (draft: ExportDraft) => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  if (init.origin === 'shell') {
    return (
      <p className="text-fg-muted">{t('source.shellNote', { count: init.documents.length })}</p>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <SegmentedControl<ResultScope>
        ariaLabel={t('source.scopeLabel')}
        value={draft.scope}
        onChange={(scope) => onChange({ ...draft, scope })}
        options={[
          { value: 'all', label: t('source.scopeAll') },
          { value: 'page', label: t('source.scopePage', { count: init.page.length }) }
        ]}
      />
      <p className="text-fg-muted">
        {draft.scope === 'all'
          ? init.origin === 'query'
            ? t('source.scopeAllQueryHint')
            : t('source.scopeAllPipelineHint')
          : t('source.scopePageHint')}
      </p>
    </div>
  )
}

function TreeSource({
  init,
  draft,
  onChange
}: {
  init: Extract<ExportInit, { origin: 'tree' }>
  draft: ExportDraft
  onChange: (draft: ExportDraft) => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const errorText = useAdminErrorText()
  const pickDatabase = init.database === undefined
  const databases = useKeyedLoad(pickDatabase ? init.connectionId : null, () =>
    window.api.explorer.listDatabases(init.connectionId).then((list) => list.map((d) => d.name))
  )
  const collections = useCollections(init.connectionId, draft.database)
  const names = useMemo(
    () => (collections.state === 'ready' ? collections.value.map((c) => c.name) : []),
    [collections]
  )

  // A database opened from the tree (or chosen) starts with all its collections checked,
  // once per database.
  const prefilled = useRef<string | null>(init.collection !== undefined ? draft.database : null)
  useEffect(() => {
    if (collections.state !== 'ready' || prefilled.current === draft.database) return
    prefilled.current = draft.database
    onChange({ ...draft, collections: names })
  }, [collections.state, draft, names, onChange])

  const setQuery = (patch: Partial<QueryText>): void =>
    onChange({ ...draft, query: { ...draft.query, ...patch } })

  return (
    <div className="flex flex-col gap-4">
      {pickDatabase &&
        (databases.state === 'ready' ? (
          <Select
            label={t('source.database')}
            value={draft.database}
            onChange={(database) => onChange({ ...draft, database, collections: [] })}
            options={[
              { value: '', label: t('source.chooseDatabase') },
              ...databases.value.map((name) => ({ value: name, label: name }))
            ]}
            className="max-w-sm"
          />
        ) : databases.state === 'error' ? (
          <InlineStatus tone="danger" role="alert">
            {errorText(databases.error)}
          </InlineStatus>
        ) : (
          <InlineStatus tone="busy">{t('source.loading')}</InlineStatus>
        ))}
      {draft.database !== '' && (
        <section aria-label={t('source.collections')} className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <h3 className="font-medium">
              {t('source.collectionsCount', {
                checked: draft.collections.length,
                total: names.length
              })}
            </h3>
            <Button
              variant="link"
              size="sm"
              onClick={() => onChange({ ...draft, collections: names })}
            >
              {t('source.selectAll')}
            </Button>
            <Button
              variant="link"
              size="sm"
              onClick={() => onChange({ ...draft, collections: [] })}
            >
              {t('source.selectNone')}
            </Button>
          </div>
          {collections.state === 'loading' && (
            <InlineStatus tone="busy">{t('source.loading')}</InlineStatus>
          )}
          {collections.state === 'error' && (
            <InlineStatus tone="danger" role="alert">
              {errorText(collections.error)}
            </InlineStatus>
          )}
          {collections.state === 'ready' && collections.value.length === 0 && (
            <p className="text-fg-muted">{t('source.noCollections')}</p>
          )}
          {collections.state === 'ready' && collections.value.length > 0 && (
            <div className="max-h-48 overflow-auto rounded-panel border border-border px-3 py-1">
              {collections.value.map((info) => (
                <Checkbox
                  key={info.name}
                  checked={draft.collections.includes(info.name)}
                  onChange={() =>
                    onChange({
                      ...draft,
                      collections: toggleIn(draft.collections, info.name, names)
                    })
                  }
                  label={
                    info.type === 'view' ? t('source.viewName', { name: info.name }) : info.name
                  }
                  mono
                />
              ))}
            </div>
          )}
        </section>
      )}
      {draft.collections.length === 1 && (
        <section aria-label={t('source.queryTitle')} className="grid grid-cols-2 gap-3">
          <TextField
            label={t('source.filter')}
            value={draft.query.filter}
            onChange={(e) => setQuery({ filter: e.target.value })}
            placeholder={t('source.filterPlaceholder')}
            mono
            spellCheck={false}
            className="col-span-2"
          />
          <TextField
            label={t('source.projection')}
            value={draft.query.projection}
            onChange={(e) => setQuery({ projection: e.target.value })}
            mono
            spellCheck={false}
          />
          <TextField
            label={t('source.sort')}
            value={draft.query.sort}
            onChange={(e) => setQuery({ sort: e.target.value })}
            mono
            spellCheck={false}
          />
          <TextField
            label={t('source.skip')}
            type="number"
            min={0}
            value={String(draft.query.skip)}
            onChange={(e) => setQuery({ skip: nonNegative(e.target.value) })}
          />
          <TextField
            label={t('source.limit')}
            hint={t('source.limitHint')}
            type="number"
            min={0}
            value={String(draft.query.limit)}
            onChange={(e) => setQuery({ limit: nonNegative(e.target.value) })}
          />
        </section>
      )}
    </div>
  )
}

function nonNegative(text: string): number {
  const value = Number.parseInt(text, 10)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}
