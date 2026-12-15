import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminGroup, Assignment, AssignmentSubject, KnownUser } from '@shared/types/auth'
import type { SavedConnection } from '@shared/types/connection'
import { Badge, ColorSwatch } from '@renderer/components/ui/Badge'
import { NativeSelect } from '@renderer/components/ui/Select'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import {
  accessOf,
  CELL_ACCESS_VALUES,
  cellToRequest,
  groupSubject,
  indexAssignments,
  userCell,
  userSubject,
  type AssignmentIndex,
  type CellAccess
} from './matrix'
import { savingKey, useAdminStore } from './store'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted'
const ROW_HEADER = 'sticky left-0 z-10 bg-surface px-3 py-1.5 text-left align-top font-medium'
const CELL = 'px-3 py-1.5 align-top'

/**
 * Groups and users × connections. Each cell sets None / Read / Read & write and saves at
 * once. User cells also show what their groups give when it is more than the direct level
 * ("Read (via dba)"), with a tooltip that lists every source.
 */
export function AccessMatrix({
  rows,
  groupRows,
  columns,
  assignments
}: {
  rows: KnownUser[]
  groupRows: AdminGroup[]
  columns: SavedConnection[]
  assignments: Assignment[]
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const id = useId()
  const index = useMemo(() => indexAssignments(assignments), [assignments])

  let body: React.JSX.Element
  if (columns.length === 0) {
    body = <Empty text={t('matrix.noConnections')} />
  } else if (rows.length === 0 && groupRows.length === 0) {
    body = <Empty text={t('matrix.noUsers')} />
  } else {
    const span = columns.length + 1
    body = (
      <div className="w-fit max-w-full overflow-auto rounded-panel border border-border">
        <table className="border-collapse">
          <thead className="border-b border-border bg-surface-muted">
            <tr>
              <td className={`${TH} sticky left-0 z-10 bg-surface-muted`} />
              {columns.map((connection) => (
                <th key={connection.config.id} scope="col" className={`${TH} min-w-44`}>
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
            <SectionRow span={span} label={t('matrix.groupsTitle')} />
            {groupRows.length === 0 ? (
              <tr className="border-b border-border">
                <td colSpan={span} className="px-3 py-2 text-fg-muted">
                  {t('matrix.noGroups')}
                </td>
              </tr>
            ) : (
              groupRows.map((group) => (
                <GroupRow key={group.id} group={group} columns={columns} index={index} />
              ))
            )}
            <SectionRow span={span} label={t('matrix.usersTitle')} />
            {rows.map((user) => (
              <UserRow key={user.sub} user={user} columns={columns} index={index} />
            ))}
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

function SectionRow({ span, label }: { span: number; label: string }): React.JSX.Element {
  return (
    <tr className="border-b border-border bg-surface-muted/60">
      <th
        scope="colgroup"
        colSpan={span}
        className="sticky left-0 px-3 py-1 text-left text-ui-xs font-semibold tracking-wide text-fg-muted uppercase"
      >
        {label}
      </th>
    </tr>
  )
}

function useLevelOptions(): { value: CellAccess; label: string }[] {
  const { t } = useTranslation('admin')
  return CELL_ACCESS_VALUES.map((value) => ({ value, label: t(`levels.${value}`) }))
}

/** One select that saves the direct assignment of a subject at once. */
function AccessSelect({
  subject,
  connectionId,
  value,
  label,
  describedBy
}: {
  subject: AssignmentSubject
  connectionId: string
  value: CellAccess
  label: string
  describedBy?: string
}): React.JSX.Element {
  const options = useLevelOptions()
  const saving = useAdminStore((state) => state.saving[savingKey(subject, connectionId)] === true)
  const setAccess = useAdminStore((state) => state.setAccess)
  return (
    <NativeSelect<CellAccess>
      ariaLabel={label}
      {...(describedBy ? { ariaDescribedBy: describedBy } : {})}
      value={value}
      options={options}
      disabled={saving}
      onChange={(next) => void setAccess(subject, connectionId, cellToRequest(next))}
      className="w-36"
    />
  )
}

function GroupRow({
  group,
  columns,
  index
}: {
  group: AdminGroup
  columns: SavedConnection[]
  index: AssignmentIndex
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const subject = groupSubject(group.id)
  const name = group.name || group.id
  return (
    <tr className="border-b border-border">
      <th scope="row" className={ROW_HEADER}>
        <span className="flex min-h-control items-center gap-2 whitespace-nowrap">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="max-w-56 truncate" title={group.id}>
              {name}
            </span>
            {name !== group.id && (
              <span className="font-mono text-ui-sm font-normal text-fg-muted">{group.id}</span>
            )}
          </span>
          {group.isAdminGroup && (
            <Badge tone="accent" title={t('source.adminGroupHint')}>
              {t('source.adminGroup')}
            </Badge>
          )}
        </span>
      </th>
      {group.isAdminGroup ? (
        <td colSpan={columns.length} className={`${CELL} align-middle text-fg-muted`}>
          {t('matrix.adminAll')}
        </td>
      ) : (
        columns.map((connection) => (
          <td key={connection.config.id} className={CELL} title={t('matrix.tipGroupLevel')}>
            <AccessSelect
              subject={subject}
              connectionId={connection.config.id}
              value={accessOf(index, subject, connection.config.id)}
              label={t('matrix.groupCellLabel', {
                group: name,
                connection: connection.config.name
              })}
            />
          </td>
        ))
      )}
    </tr>
  )
}

function UserRow({
  user,
  columns,
  index
}: {
  user: KnownUser
  columns: SavedConnection[]
  index: AssignmentIndex
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const name = user.name || user.sub
  return (
    <tr className="border-b border-border last:border-b-0">
      <th scope="row" className={ROW_HEADER}>
        <span className="flex min-h-control items-center gap-2 whitespace-nowrap">
          <span className="max-w-56 truncate" title={user.sub}>
            {name}
          </span>
          {user.isAdmin && <Badge tone="accent">{t('adminLabel')}</Badge>}
        </span>
      </th>
      {user.isAdmin ? (
        <td colSpan={columns.length} className={`${CELL} align-middle text-fg-muted`}>
          {t('matrix.adminAll')}
        </td>
      ) : (
        columns.map((connection) => (
          <UserCellView
            key={connection.config.id}
            user={user}
            connection={connection}
            index={index}
          />
        ))
      )}
    </tr>
  )
}

function UserCellView({
  user,
  connection,
  index
}: {
  user: KnownUser
  connection: SavedConnection
  index: AssignmentIndex
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const hintId = useId()
  const connectionId = connection.config.id
  const cell = userCell(index, user, connectionId)
  const level = (value: CellAccess): string => t(`levels.${value}`)
  const tooltip = [
    t('matrix.tipDirect', { level: level(cell.direct) }),
    ...cell.inherited.groups.map((g) =>
      t('matrix.tipGroup', { group: g.id, level: level(g.access) })
    ),
    t('matrix.tipEffective', { level: level(cell.effective) })
  ].join('\n')
  return (
    <td className={CELL} title={tooltip}>
      <div className="flex flex-col gap-0.5">
        <AccessSelect
          subject={userSubject(user.sub)}
          connectionId={connectionId}
          value={cell.direct}
          label={t('matrix.cellLabel', {
            user: user.name || user.sub,
            connection: connection.config.name
          })}
          {...(cell.raisedByGroups ? { describedBy: hintId } : {})}
        />
        {cell.raisedByGroups && (
          <span id={hintId} className="max-w-36 truncate text-ui-xs text-fg-muted">
            {t('matrix.via', {
              level: level(cell.effective),
              groups: cell.inherited.via.join(', ')
            })}
          </span>
        )}
      </div>
    </td>
  )
}

function Empty({ text }: { text: string }): React.JSX.Element {
  return (
    <p className="rounded-panel border border-border px-3 py-4 text-center text-fg-muted">{text}</p>
  )
}
