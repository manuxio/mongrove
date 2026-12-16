import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { connectionLabelParts } from '@shared/connections/label'
import type { ImportPreviewItem, ImportWarning } from '@shared/types/connection-transfer'
import { NativeSelect } from '@renderer/components/ui/Select'
import { EnvironmentBadge } from '../EnvironmentBadge'
import { useConnectionTag } from '../useConnectionTag'
import type { ItemChoice } from './import-choices'

/** File fields named in `fileDropped` warnings, with their translation keys. */
const FILE_FIELDS: Record<string, string> = {
  'tls.caFile': 'fileFields.caFile',
  'tls.certificateFile': 'fileFields.certificateFile',
  'tls.keyFile': 'fileFields.keyFile',
  'ssh.privateKeyFile': 'fileFields.sshKey'
}

function useWarningText(): (warning: ImportWarning) => string {
  const { t } = useTranslation('connectionTransfer')
  return (warning) => {
    if (warning.code === 'fileDropped') {
      const key = FILE_FIELDS[warning.detail ?? '']
      return t('warnings.fileDropped', { field: key ? t(key) : (warning.detail ?? '') })
    }
    return t(`warnings.${warning.code}`, { detail: warning.detail ?? '' })
  }
}

export interface ImportPreviewItemRowProps {
  item: ImportPreviewItem
  choice: ItemChoice
  onChange: (choice: ItemChoice) => void
}

/** One previewed connection: selection (or duplicate resolution), label and warnings. */
export function ImportPreviewItemRow({
  item,
  choice,
  onChange
}: ImportPreviewItemRowProps): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  const tagOf = useConnectionTag()
  const warningText = useWarningText()
  const id = useId()
  const { config, duplicate } = item
  const { name, address } = connectionLabelParts(config)

  return (
    <li className="flex flex-col gap-1 border-b border-border px-4 py-2.5 last:border-b-0">
      <div className="flex min-w-0 items-center gap-3">
        {duplicate ? (
          <span className="size-4 shrink-0" aria-hidden />
        ) : (
          <input
            id={id}
            type="checkbox"
            checked={choice !== 'skip'}
            onChange={(event) => onChange(event.target.checked ? 'import' : 'skip')}
            aria-label={t('import.selectItem', { name })}
            className="size-4 shrink-0 accent-accent"
          />
        )}
        <EnvironmentBadge environment={config.appearance.environment} />
        <label htmlFor={duplicate ? undefined : id} className="min-w-0 truncate font-medium">
          {name}
        </label>
        <span className="min-w-0 flex-1 truncate font-mono text-ui-sm text-fg-muted">
          {[address, tagOf(config)].filter((part) => part !== '').join(' ')}
        </span>
        {duplicate && (
          <NativeSelect<ItemChoice>
            value={choice}
            onChange={onChange}
            ariaLabel={t('import.resolution', { name })}
            className="w-44 shrink-0"
            options={[
              { value: 'skip', label: t('import.resolutions.skip') },
              { value: 'rename', label: t('import.resolutions.rename') },
              { value: 'replace', label: t('import.resolutions.replace') }
            ]}
          />
        )}
      </div>
      {(duplicate || item.warnings.length > 0) && (
        <ul className="flex flex-col gap-0.5 pl-7 text-ui-sm">
          {duplicate && (
            <li className="text-warning">
              {t(duplicate.by === 'name' ? 'import.duplicateByName' : 'import.duplicateByHost', {
                name: duplicate.name
              })}
            </li>
          )}
          {item.warnings.map((warning) => (
            <li
              key={`${warning.code}:${warning.detail ?? ''}`}
              className="break-words text-fg-muted"
            >
              {warningText(warning)}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
