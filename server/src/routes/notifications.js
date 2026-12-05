import { Router } from 'express'
import { query } from '../db.js'
import { wrap, auth } from '../util.js'

const r = Router()
r.use(auth())

r.get('/', wrap(async (req, res) => {
  const items = await query(`SELECT id,type,title,body,read,created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50`, [req.user.id])
  const [{ n }] = await query(`SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND NOT read`, [req.user.id])
  res.json({ unread: n, items })
}))

r.post('/read-all', wrap(async (req, res) => {
  await query('UPDATE notifications SET read=true WHERE user_id=$1 AND NOT read', [req.user.id])
  res.json({ ok: true })
}))

// Scoped by user_id so one user cannot mark another's notification.
r.patch('/:id/read', wrap(async (req, res) => {
  await query('UPDATE notifications SET read=true WHERE id=$1 AND user_id=$2', [Number(req.params.id), req.user.id])
  res.json({ ok: true })
}))

export default r
