export const saveFailureMessage =
  'We could not confirm that your commodity details were saved. Try again later.'

export async function submitCommodityForm(form) {
  const body = new URLSearchParams(new FormData(form))
  const controls = Array.from(
    form.querySelectorAll('button, input, select, textarea'),
    (control) => ({ control, disabled: control.disabled })
  )
  for (const { control } of controls) {
    control.disabled = true
  }

  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body
    })

    if (response.status === 401) {
      return { redirectUrl: '/auth/sign-in' }
    }

    if (response.redirected) {
      return { redirectUrl: response.url }
    }

    const result = await response.json()
    if (result.success) {
      return result.redirectUrl ? { redirectUrl: result.redirectUrl } : {}
    }
    return {
      error: {
        id: 'save-commodity',
        message: result.message ?? saveFailureMessage
      }
    }
  } finally {
    for (const { control, disabled } of controls) {
      control.disabled = disabled
    }
  }
}
