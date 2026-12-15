import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Assignment, KnownUser } from '@shared/types/auth'
import type { SavedConnection } from '@shared/types/connection'
import { Badge, ColorSwatch } from '@renderer/components/ui/Badge'
import { NativeSelect } from '@renderer/components/ui/Select'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import {
  accessOf,
  CELL_ACCESS_VALUES,
  cellToRequest,
  indexAssignments,
  type CellAccess
} from './matrix'
import { savingKey, useAdminStore } from './store'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted'

/** Users × connections; each cell sets None / Read / Read & write and saves at once. */
export function AccessMatrix({
  rows,
  columns,
  assignments
}: {
  rows: KnownUser[]
  columns: SavedConnection[]
  assignments: Assignment[]
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const id = useId()
  const index = useMemo(() => indexAssignments(assignments), [assignments])
  const saving = useAdminStore((state) => state.saving)
  const setAccess = useAdminStore((state) => state.setAccess)
  const options = CELL_ACCESS_VALUES.map((value) => ({ value, label: t(`levels.${value}`) }))

  let body: React.JSX.Element
  if (columns.length === 0) {
    body = <Empty text={t('matrix.noConnections')} />
  } else if (rows.length === 0) {
    body = <Empty text={t('matrix.noUsers')} />
  } else {
    body = (
      <div className="w-fit max-w-full overflow-auto rounded-panel border border-border">
        <table className="border-collapse">
          <thead className="border-b border-border bg-surface-muted">
            <tr>
              <th scope="col" className={`${TH} sticky left-0 z-10 bg-surface-muted`}>
                {t('matrix.user')}
              </th>
              {columns.map((connection) => (
                <th key={connection.config.id} scope="col" className={`${TH} min-w-40`}>
                  <span className="flex items-center gap-1.5 font-semibold text-fg">
                    <ColorSwatch color={connection.config.appearance.color} />
                    <EnvironmentBadge environment={connection.config.appearance.environment} />
                    <span className="max-w-48 truncate" title={connection.config.name}>
                      {connection.config.name}
                    </span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((user) => {
              const name = user.name || user.sub
              return (
                <tr key={user.sub} className="border-b border-border last:border-b-0">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-surface px-3 py-1.5 text-left font-medium"
                  >
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      <span className="max-w-56 truncate" title={user.sub}>
                        {name}
                      </span>
                      {user.isAdmin && <Badge tone="accent">{t('adminLabel')}</Badge>}
                    </span>
                  </th>
                  {user.isAdmin ? (
                    <td colSpan={columns.length} className="px-3 py-1.5 text-fg-muted">
                      {t('matrix.adminAll')}
                    </td>
                  ) : (
                    columns.map((connection) => {
                      const connectionId = connection.config.id
                      const value = accessOf(index, user.sub, connectionId)
                      return (
                        <td key={connectionId} className="px-3 py-1.5">
                          <NativeSelect<CellAccess>
                            ariaLabel={t('matrix.cellLabel', {
                              user: name,
                              connection: connection.config.name
                            })}
                            value={value}
                            options={options}
                            disabled={saving[savingKey(user.sub, connectionId)] === true}
                            onChange={(next) =>
                              void setAccess(user.sub, connectionId, cellToRequest(next))
                            }
                            className="w-36"
                          />
                        </td>
                      )
                    })
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <div className="flex flex-col">
        <h3 id={`${id}-title`} className="font-semibold">
          {t('matrix.title')}
        </h3>
        <p className="text-ui-sm text-fg-muted">{t('matrix.hint')}</p>
      </div>
      {body}
    </section>
  )
}

function Empty({ text }: { text: string }): React.JSX.Element {
  return (
    <p className="rounded-panel border border-border px-3 py-4 text-center text-fg-muted">{text}</p>
  )
}
