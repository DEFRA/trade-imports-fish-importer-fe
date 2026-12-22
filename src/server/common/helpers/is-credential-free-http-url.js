// An HTTP(S) URL without embedded credentials, safe to call or to allow as a form target.
export function isCredentialFreeHttpUrl(url) {
  return Boolean(
    url &&
    ['http:', 'https:'].includes(url.protocol) &&
    !url.username &&
    !url.password
  )
}
