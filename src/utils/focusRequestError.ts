export function focusRequestError(error: string | null, target: Pick<HTMLElement, 'focus'> | null): void {
  if (error) target?.focus()
}
