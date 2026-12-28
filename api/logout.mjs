import { endpoint, setCookie } from './_lib.mjs'

export default endpoint(['POST'], async (req, res) => { setCookie(res, 'session', '', 0); setCookie(res, 'code', '', 0); return { ok: true } })
