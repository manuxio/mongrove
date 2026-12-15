/**
 * Error of an invalid field shown over the content under it (a small popover anchored to
 * the field), so the row keeps its height. The field must sit in a `relative` box with the
 * `group/field` class: the message shows while the field has the focus; otherwise the red
 * border and the field's tooltip tell the error.
 */
export function InlineError({ id, message }: { id: string; message: string }): React.JSX.Element {
  return (
    <p
      id={id}
      role="alert"
      className="pointer-events-none absolute top-full left-0 z-30 mt-1 hidden w-max max-w-80 rounded-chip border border-danger bg-popover px-2 py-1 font-sans text-ui-xs break-words whitespace-normal text-danger shadow-lg group-focus-within/field:block"
    >
      {message}
    </p>
  )
}
