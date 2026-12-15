import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, type ButtonProps } from '@renderer/components/ui/Button'
import { CheckIcon } from '@renderer/components/ui/icons'
import { copyText } from '@renderer/lib/clipboard'
import { CopyIcon } from './icons'

const FEEDBACK_MS = 1500

/** Copies `text`; the label says "Copied" (or "Copy failed") for a moment. */
export function CopyButton({
  text,
  label,
  variant = 'secondary',
  size = 'md'
}: {
  text: string
  /** Already translated. */
  label: string
  variant?: ButtonProps['variant']
  size?: ButtonProps['size']
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(() => setState('idle'), FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [state])

  return (
    <Button
      variant={variant}
      size={size}
      onClick={() => {
        copyText(text).then(
          () => setState('copied'),
          () => setState('failed')
        )
      }}
    >
      {state === 'copied' ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      <span aria-live="polite">
        {state === 'copied' ? t('copied') : state === 'failed' ? t('copyFailed') : label}
      </span>
    </Button>
  )
}
