const ukDateTimeParts = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Europe/London'
})

// Formats a date or epoch milliseconds as the designs show, for example 02/12/2026 10:10, in UK time.
export function formatUkDateTime(value) {
  const part = Object.fromEntries(
    ukDateTimeParts
      .formatToParts(value)
      .map(({ type, value: text }) => [type, text])
  )
  return `${part.day}/${part.month}/${part.year} ${part.hour}:${part.minute}`
}
