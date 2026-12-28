import { expect, test } from '@playwright/test'

const RIGHT = 'ఈ వీడియోలో గుంతలు స్పష్టంగా కనిపిస్తున్నాయి.'
const MIXED = ['ఈ வீடியோలో ', 'गड्ढे स्पष्टగా కనిపిస్తున్నప్పటికీ, AI ', 'இன்னும் வீடியோவை முழுமையாக ஆய்வு செய்து முடிக்கలేదు.'] // seen on the live site
const second = Buffer.alloc(48000).toString('base64') // of sound at 24 kHz

// Stands in for the site and for Gemini Live. `reply` is what the guide's transcript says, piece by piece.
async function guide(page, reply, caption) {
  const seen = { captions: [], languages: [] }
  await page.route('**/api/**', (route) => {
    const r = route.request(), path = new URL(r.url()).pathname.slice(4)
    if (path === '/session') return route.fulfill({ json: { user: { id: 'a'.repeat(32), name: 'Asha', email: 'asha@example.com', role: 'inspector' }, device: true, mail: true, assistant: true, max_upload_mb: 2000, idle_seconds: 300 } })
    if (path === '/guide') { seen.languages.push(r.postDataJSON().language); return route.fulfill({ json: { pass: 'p', model: 'models/m' } }) }
    if (path === '/caption') { seen.captions.push(r.postDataJSON()); return caption(route) }
    return route.fulfill({ status: 404, body: '' })
  })
  await page.routeWebSocket(/generativelanguage/, (ws) => ws.onMessage((raw) => {
    const m = JSON.parse(raw), say = (serverContent) => ws.send(JSON.stringify({ serverContent }))
    if (m.setup) return ws.send('{"setupComplete":{}}')
    if (!m.realtimeInput?.text) return
    for (const text of reply) { say({ modelTurn: { parts: [{ inlineData: { data: second } }] } }); say({ outputTranscription: { text } }) }
    seen.finish = () => say({ turnComplete: true })
  }))
  await page.goto('/')
  await page.locator('.ask-road').click()
  return seen
}
const ask = async (page, words) => { await page.getByLabel('Message to the road guide').fill(words); await page.getByRole('button', { name: 'Send' }).click() }

test('a caption in the letters of several languages is corrected from the sound', async ({ page }) => {
  const seen = await guide(page, MIXED, (route) => route.fulfill({ json: { text: RIGHT } })), said = page.locator('.talk .says')
  await ask(page, 'ఈ వీడియోలో గుంతలు కనిపిస్తున్నాయా?')
  await expect(said).toHaveText('ఈ …') // never the wrong letters, not even for a moment
  seen.finish()
  await expect(said).toHaveText(RIGHT)
  expect(seen.captions).toHaveLength(1)
  expect(seen.captions[0].languages[0]).toBe('te-IN')
  expect(Buffer.from(seen.captions[0].audio, 'base64')).toHaveLength(3 * 32000)
  await page.getByRole('button', { name: 'End', exact: true }).click()
  await ask(page, 'ధన్యవాదాలు')
  await expect.poll(() => seen.languages).toEqual([null, 'te-IN']) // the next conversation starts with the hint
})

test('a good caption is left alone, and a failed correction still shows the words', async ({ page }) => {
  const reply = ['Pothole 3 ', 'is the largest.'], seen = await guide(page, reply, (route) => route.fulfill({ status: 502, json: { error: 'no' } })), said = page.locator('.talk .says')
  await ask(page, 'Which one is the largest?')
  await expect(said).toHaveText('Pothole 3 is the largest.')
  seen.finish()
  reply.splice(0, 2, ...MIXED)
  await page.waitForTimeout(300)
  expect(seen.captions).toHaveLength(0)
  await ask(page, 'మళ్ళీ చెప్పు')
  await expect(said.last()).toHaveText('ఈ …')
  seen.finish()
  await expect(said.last()).toHaveText(MIXED.join(''))
})
