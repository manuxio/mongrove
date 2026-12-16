import { useTranslation } from 'react-i18next'
import type { ReplicaMember, ReplicationInfo } from '@shared/types/server-status'
import { Badge, type BadgeTone } from '@renderer/components/ui/Badge'
import { useFormat } from '@renderer/lib/i18n'
import { LAG_WARNING_SECONDS } from './metrics'
import { StatusErrorLine } from './StatusErrorState'

function stateTone(member: ReplicaMember): BadgeTone {
  if (member.health !== 1 && member.state !== 'ARBITER') return 'danger'
  if (member.state === 'PRIMARY') return 'success'
  if (member.state === 'SECONDARY') {
    return (member.lagSeconds ?? 0) >= LAG_WARNING_SECONDS ? 'warning' : 'accent'
  }
  return 'neutral'
}

const CELL = 'px-3 py-2'
const HEAD = `${CELL} text-left text-ui-xs font-semibold tracking-wide text-fg-muted uppercase`

/** Replica set members: host, state, health, lag, ping (mockup 06, `replSetGetStatus`). */
export function ReplicaSetPanel({ info }: { info: ReplicationInfo }): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const { formatNumber } = useFormat()
  const dash = t('indicators.none')
  return (
    <section
      aria-label={t('replica.title')}
      className="flex min-w-0 flex-col gap-2 rounded-panel border border-border bg-surface py-4"
    >
      <h3 className="px-4 font-semibold text-fg">
        {info.available ? t('replica.titleWithName', { name: info.setName }) : t('replica.title')}
      </h3>
      {!info.available ? (
        <div className="px-4">
          <StatusErrorLine error={{ code: info.code, message: info.message }} />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={HEAD}>
                  {t('replica.member')}
                </th>
                <th scope="col" className={HEAD}>
                  {t('replica.state')}
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  {t('replica.lag')}
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  {t('replica.ping')}
                </th>
              </tr>
            </thead>
            <tbody>
              {info.members.map((member) => (
                <tr key={member.name} className="border-b border-border last:border-b-0">
                  <td className={`${CELL} font-mono break-all`}>
                    {member.name}
                    {member.self && (
                      <span className="ml-2 font-sans text-ui-xs text-fg-muted">
                        {t('replica.self')}
                      </span>
                    )}
                  </td>
                  <td className={CELL}>
                    <Badge tone={stateTone(member)}>
                      {member.health === 1
                        ? member.state
                        : t('replica.down', { state: member.state })}
                    </Badge>
                  </td>
                  <td
                    className={`${CELL} text-right tabular-nums ${
                      (member.lagSeconds ?? 0) >= LAG_WARNING_SECONDS ? 'text-warning' : ''
                    }`}
                  >
                    {member.lagSeconds === undefined
                      ? dash
                      : t('replica.seconds', { seconds: formatNumber(member.lagSeconds) })}
                  </td>
                  <td className={`${CELL} text-right tabular-nums`}>
                    {member.pingMs === undefined
                      ? dash
                      : t('replica.ms', { ms: formatNumber(member.pingMs) })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
