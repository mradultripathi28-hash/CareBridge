import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { get, post, put, getToken, setToken, setUnauthorizedHandler } from './api.js'
import { disablePush } from './push.js'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(!!getToken())

  const logout = useCallback(() => {
    disablePush().catch(() => {})   // starts while the token is still set
    setToken(null); setUser(null)
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(logout)
    if (!getToken()) return
    get('/auth/me').then((r) => setUser(r.user)).catch(() => setToken(null)).finally(() => setLoading(false))
  }, [logout])

  const finish = (r) => { setToken(r.token); setUser(r.user); return r.user }
  // Returns { mfaToken } when a second step is needed; otherwise signs in and returns the user.
  const login = async (email, password) => {
    const r = await post('/auth/login', { email, password })
    return r.mfaRequired ? { mfaToken: r.mfaToken } : finish(r)
  }
  const loginMfa = async (mfaToken, body) => finish(await post('/auth/mfa/login', { mfaToken, ...body }))
  const register = async (form) => finish(await post('/auth/register', form))
  const registerDoctor = async (form) => finish(await post('/auth/register-doctor', form))
  // Saves the patient's profile and updates the signed-in user.
  const refresh = async (profile) => { const r = await put('/auth/profile', profile); setUser(r.user); return r.user }

  return <AuthCtx.Provider value={{ user, loading, login, loginMfa, register, registerDoctor, logout, refresh }}>{children}</AuthCtx.Provider>
}

export const homeFor = (role) => ({ patient: '/patient', doctor: '/doctor', admin: '/admin', lab: '/lab', pharmacist: '/pharmacy', receptionist: '/reception' })[role] ?? '/'
