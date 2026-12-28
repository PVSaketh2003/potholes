import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

// Every browser on an iPhone is Safari inside, whatever it calls itself.
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1'
const user = { id: 'a'.repeat(32), name: 'Asha', email: 'asha@example.com', role: 'inspector' }

async function upload(page) {
  await page.route('**/api/**', (r) => (r.request().url().endsWith('/session') ? r.fulfill({ json: { user, device: true, mail: true, assistant: false, max_upload_mb: 2000, idle_seconds: 300 } }) : r.fulfill({ status: 404, body: '' })))
  await page.goto('/surveys')
  await page.locator('input[type=file]').first().setInputFiles(fileURLToPath(new URL('./road.mp4', import.meta.url)))
  await expect(page).toHaveURL(/\/surveys\/[0-9a-f-]{36}$/, { timeout: 20000 })
}
const engines = (context) => { const got = new Set(); context.on('request', (r) => { if (r.url().endsWith('.wasm')) got.add(/asyncify/.test(r.url()) ? 'graphics' : 'plain') }); return got }

test.describe('on an iPhone', () => {
  test.use({ userAgent: IPHONE, hasTouch: true })
  test('the scan never loads the engine that makes Safari close the page', async ({ page, context }) => {
    test.setTimeout(120000)
    const got = engines(context)
    await upload(page)
    await expect(page.locator('.play')).toBeVisible({ timeout: 100000 })
    expect([...got]).toEqual(['plain'])
  })
})

test('a page that keeps closing stops scanning instead of looping, and can try again', async ({ page }) => {
  test.setTimeout(120000)
  await upload(page)
  for (let i = 0; i < 4; i++) { await expect(page.locator('.scan-text')).toBeVisible(); await page.waitForTimeout(400); await page.reload() }
  await expect(page.getByText('Your device closed this page several times')).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.play')).toBeVisible({ timeout: 100000 })
})

test('a browser without a video decoder still scans', async ({ page, context }) => {
  test.setTimeout(120000)
  await context.route(/scan\.worker/, async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, body: `self.VideoDecoder=undefined;${await a.text()}` }) })
  await upload(page)
  await expect(page.locator('.play')).toBeVisible({ timeout: 100000 })
  await expect(page.locator('.hole').first()).toBeVisible()
})

test('the video plays smoothly while it is being scanned', async ({ page }) => {
  test.setTimeout(120000)
  await upload(page)
  await page.locator('.scan video').waitFor({ timeout: 40000 })
  const seen = await page.evaluate(() => new Promise((ok) => {
    const v = document.querySelector('.scan video'), at = [], frame = (now) => { at.push(now); v.requestVideoFrameCallback(frame) }
    v.requestVideoFrameCallback(frame)
    setTimeout(() => ok({ fps: (at.length - 1) / ((at.at(-1) - at[0]) / 1000), pause: Math.max(...at.slice(1).map((t, i) => t - at[i])) }), 2500)
  }))
  expect(seen.fps).toBeGreaterThan(20)
  expect(seen.pause).toBeLessThan(400) // starting over at the end takes a moment
})
