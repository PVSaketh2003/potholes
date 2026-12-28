// Emails a six-digit code. The first call answers with a small puzzle, which costs a browser half a second and a flood of bots a lot more.
import { createHash, randomInt, randomUUID } from 'node:crypto'
import nodemailer from 'nodemailer'
import { CODE_LIFE, Refuse, address, body, count, endpoint, ip, keyed, limit, needMail, read, setCookie, sign } from './_lib.mjs'

const BITS = 15, WAIT = 60, A_DAY = 300 // Gmail stops at about 500 a day
const post = nodemailer.createTransport({
  host: process.env.MAIL_HOST || 'smtp.gmail.com', port: Number(process.env.MAIL_PORT || 465), secure: !process.env.MAIL_HOST,
  auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASSWORD }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
})
const text = (code) => `Your Potholes sign-in code is ${code}\n\nIt works once, for the next 10 minutes.\nIf you did not ask for it, ignore this email. Nobody can sign in without the code.\n`
const html = (code) => `<div style="margin:0;padding:32px 16px;background:#1f2428;font-family:Helvetica,Arial,sans-serif;color:#f3f1ea"><div style="max-width:440px;margin:0 auto;background:#2a3136;border-radius:16px;padding:32px"><p style="margin:0 0 18px;font-size:22px;font-weight:bold;color:#f3f1ea">Potholes</p><p style="margin:0 0 14px;font-size:16px;color:#f3f1ea">Your sign-in code is</p><p style="margin:0 0 22px;padding:16px;border:3px dashed #ff3b8d;border-radius:12px;text-align:center;font-size:36px;font-weight:bold;letter-spacing:8px;color:#ffffff">${code}</p><p style="margin:0;font-size:14px;line-height:1.5;color:#b0b8bb">It works once, for the next 10 minutes. If you did not ask for it, ignore this email. Nobody can sign in without the code.</p></div></div>`

const solved = (puzzle, answer) => {
  if (typeof answer !== 'string' || !/^\d{1,12}$/.test(answer)) return false
  return createHash('sha256').update(`${puzzle}:${answer}`).digest().readUInt32BE(0) >>> (32 - BITS) === 0
}

export default endpoint(['POST'], async (req, res) => {
  needMail()
  const data = await body(req), em = address(data), nm = (typeof data.name === 'string' ? data.name : '').replace(/[\p{C}<>]/gu, '').trim().slice(0, 80) || em.split('@')[0]
  await limit(`ask:${ip(req)}`, 60, 600)
  const puzzle = typeof data.puzzle === 'string' ? await read(data.puzzle, 'puzzle') : null
  if (!puzzle || puzzle.em !== keyed(em)) throw new Refuse(428, 'One moment.', { puzzle: await sign('puzzle', { em: keyed(em), jti: randomUUID() }, 180), bits: BITS })
  if (!solved(data.puzzle, data.answer) || (await count(`puzzle:${puzzle.jti}`, 86400)) > 1) throw new Refuse(400, 'That did not work. Try again.')

  if ((await count(`wait:${em}`, WAIT)) > 1) throw new Refuse(429, 'A code was sent a moment ago. Wait a minute, then ask for another.', { wait: WAIT })
  await limit(`code:${em}`, 6, 3600, 'Too many codes were sent to this address. Try again in an hour.')
  await limit(`code-ip:${ip(req)}`, 12, 3600, 'Too many codes were asked for from here. Try again in an hour.')
  await limit('mail', A_DAY, 86400, 'No more codes can be sent today. Try again tomorrow.')

  const code = String(randomInt(10 ** 6)).padStart(6, '0'), jti = randomUUID()
  try {
    await post.sendMail({ from: { name: 'Potholes', address: process.env.MAIL_USER }, to: { name: '', address: em }, subject: `${code} is your Potholes sign-in code`, text: text(code), html: html(code) })
  } catch (e) {
    console.error('code not sent', e.code, e.responseCode)
    if (e.code === 'EENVELOPE') throw new Refuse(400, 'That address does not accept email. Check it for typos.', { field: 'email' })
    throw new Refuse(503, 'The email could not be sent. Try again in a minute.')
  }
  setCookie(res, 'code', await sign('code', { em, nm, jti, h: keyed(`${jti}|${em}|${code}`) }, CODE_LIFE), CODE_LIFE) // a keyed hash: the code itself is only in the email
  return { sent: true, wait: WAIT, minutes: CODE_LIFE / 60 }
})
