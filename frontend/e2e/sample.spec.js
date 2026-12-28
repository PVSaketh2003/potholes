import { expect, test } from '@playwright/test'

// Adds up unexpected layout movement, the same way Core Web Vitals does.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ json: { user: { id: 1, name: 'Asha', email: 'asha@example.com', role: 'inspector' }, max_upload_mb: 500, idle_seconds: 300 } }))
  page.problems = []
  page.on('pageerror', (e) => page.problems.push(e.message))
  await page.addInitScript(() => {
    window.shift = 0
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.shift += e.value })).observe({ type: 'layout-shift', buffered: true })
  })
})
test.afterEach(async ({ page }) => {
  expect(page.problems).toEqual([])
  expect(await page.evaluate(() => window.shift)).toBeLessThan(0.1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test('the welcome page opens the sample', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.getByRole('link', { name: 'Explore a real road' }).click()
  await expect(page).toHaveURL(/\/sample$/)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})

test('footage plays and the pothole list seeks it', async ({ page }) => {
  await page.goto('/sample')
  const time = () => page.evaluate(() => document.querySelector('video').currentTime)
  await page.locator('.play').click()
  await expect.poll(time).toBeGreaterThan(0.5)
  await page.locator('.play').click()
  const holes = page.locator('.hole')
  await expect(holes.first()).toBeVisible()
  const before = await time()
  await page.locator('.pick').last().click()
  await expect.poll(time).not.toBe(before)
})

test('the 3D road draws', async ({ page }) => {
  await page.goto('/sample')
  await page.getByRole('button', { name: 'Road in 3D' }).click()
  await expect(page.locator('.road3d canvas')).toBeVisible({ timeout: 15000 })
})

test('the opening scene draws, and the page ends with who made it', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.descent.ready canvas')).toBeVisible({ timeout: 15000 })
  await page.locator('.bottom').scrollIntoViewIfNeeded()
  await expect(page.locator('.made')).toHaveText('Designed and built by PV Sairam Saketh')
  await expect(page.locator('.iron canvas')).toBeVisible({ timeout: 15000 })
})

test('a pothole on the shelf opens the sample at that pothole', async ({ page }) => {
  await page.goto('/')
  const third = page.locator('.finds a').nth(2)
  await third.scrollIntoViewIfNeeded()
  await third.click()
  await expect(page).toHaveURL(/\/sample#3$/)
  await expect(page.locator('.hole.on')).toContainText('Pothole 3')
})
