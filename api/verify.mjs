import { Refuse, address, body, cookie, count, endpoint, ip, keyed, letIn, limit, needMail, person, read, same, setCookie } from './_lib.mjs'

const TRIES = 5
export default endpoint(['POST'], async (req, res) => {
  needMail()
  const data = await body(req), em = address(data), code = String(data.code ?? '').replace(/\s/g, '').slice(0, 12), wrong = () => new Refuse(401, 'That code is wrong or has expired.', { field: 'code' })
  await limit(`guess-ip:${ip(req)}`, 30, 600, 'Too many tries. Wait ten minutes.')
  await limit(`guess:${em}`, 30, 3600, 'Too many tries for this address. Wait an hour.')
  const asked = await read(cookie(req, 'code'), 'code')
  if (!asked || asked.em !== em) throw wrong()
  if ((await count(`tries:${asked.jti}`, 86400)) > TRIES) { setCookie(res, 'code', '', 0); throw new Refuse(429, 'Too many wrong codes. Ask for a new one.', { field: 'code' }) }
  if (!same(asked.h, keyed(`${asked.jti}|${em}|${code}`))) throw wrong()
  if ((await count(`used:${asked.jti}`, 86400)) > 1) throw wrong() // a code works once
  setCookie(res, 'code', '', 0)
  await letIn(res, { em, nm: asked.nm })
  return { user: person({ em, nm: asked.nm }) }
})
