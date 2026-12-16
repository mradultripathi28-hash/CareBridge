// Empty = same origin (dev proxy / nginx). On Vercel, set VITE_API_URL to the API's address, e.g. https://api.example.com
const API = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '') + '/api'
const TOKEN_KEY = 'cb_token'

export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY))

export class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code }
}

let onUnauthorized = () => {}
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn }

export async function api(method, path, body, extraHeaders) {
  const token = getToken()
  let res
  try {
    res = await fetch(API + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Is it running?')
  }
  // A host that has no API answers /api/... with the web page (HTML). Treat that as "no API", not as data.
  if (res.ok && !(res.headers.get('content-type') ?? '').includes('json'))
    throw new ApiError(0, 'The API is not reachable at this address. Set VITE_API_URL to the address of the API and redeploy.')
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized()
    throw new ApiError(res.status, data?.error ?? 'Request failed', data?.code)
  }
  return data
}

// Authenticated file download (the token goes in a header, never in the URL).
export async function download(path, fallbackName) {
  let res
  try { res = await fetch(API + path, { headers: { Authorization: `Bearer ${getToken()}` } }) }
  catch { throw new ApiError(0, 'Cannot reach the server. Is it running?') }
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error ?? 'Download failed')
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName
  const url = URL.createObjectURL(await res.blob())
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const get = (p) => api('GET', p)
export const post = (p, b) => api('POST', p, b ?? {})
export const put = (p, b) => api('PUT', p, b ?? {})
export const patch = (p, b) => api('PATCH', p, b ?? {})
export const del = (p) => api('DELETE', p)
