import { useTranslation } from 'react-i18next'
import { PAGE_SIZES } from '@shared/types/settings'
import { IconButton } from '@renderer/components/ui/IconButton'
import { NativeSelect } from '@renderer/components/ui/Select'
import { NextPageIcon, PreviousPageIcon } from '../results/icons'

interface GridFsPagerProps {
  page: number
  pageSize: number
  hasMore: boolean
  disabled: boolean
  onPage: (page: number) => void
  onPageSize: (pageSize: number) => void
}

/** Previous / next page and the page size. */
export function GridFsPager({
  page,
  pageSize,
  hasMore,
  disabled,
  onPage,
  onPageSize
}: GridFsPagerProps): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const options = PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))
  return (
    <div className="flex items-center justify-end gap-2" role="group" aria-label={t('pager.label')}>
      <span className="text-fg-muted">{t('pager.page', { page: page + 1 })}</span>
      <IconButton
        size="sm"
        label={t('pager.previous')}
        disabled={disabled || page === 0}
        onClick={() => onPage(page - 1)}
      >
        <PreviousPageIcon />
      </IconButton>
      <IconButton
        size="sm"
        label={t('pager.next')}
        disabled={disabled || !hasMore}
        onClick={() => onPage(page + 1)}
      >
        <NextPageIcon />
      </IconButton>
      <NativeSelect
        ariaLabel={t('pager.pageSize')}
        value={String(pageSize)}
        onChange={(value) => onPageSize(Number(value))}
        options={options}
        className="w-20"
      />
    </div>
  )
}
