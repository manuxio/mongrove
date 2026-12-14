import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { connectionLabelParts } from '@shared/connections/label'
import type { ConnectionConfig } from '@shared/types/connection'

/**
 * Returns a function giving the translated tag of a connection label (§1): "direct",
 * "replica set: rs0", "SRV". Use with `connectionLabelParts(config).name` / `.address`.
 */
export function useConnectionTag(): (config: ConnectionConfig) => string {
  const { t } = useTranslation('connections')
  return useCallback(
    (config: ConnectionConfig) => {
      const { tag } = connectionLabelParts(config)
      if (tag.key === 'replicaSet') {
        return tag.replicaSet
          ? t('tag.replicaSet', { name: tag.replicaSet })
          : t('tag.replicaSetUnnamed')
      }
      return t(`tag.${tag.key}`)
    },
    [t]
  )
}
