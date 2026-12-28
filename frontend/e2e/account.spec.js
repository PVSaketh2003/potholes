import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const video = { name: 'my road.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not really a video') }

test('without a server, a video is scanned in the browser, kept, and can be removed', async ({ page }) => {
  test.setTimeout(120000)
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, body: 'no API here' })) // as on a site with no server
  await page.goto('/')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Upload your video' }).first().click()
  await (await chooser).setFiles(fileURLToPath(new URL('./road.mp4', import.meta.url)))
  await expect(page).toHaveURL(/\/surveys\/[0-9a-f-]{36}$/, { timeout: 20000 })
  await expect(page.locator('.hole').first()).toBeVisible({ timeout: 90000 })
  const found = await page.locator('.hole').count()
  await page.locator('.hole select').first().selectOption('repaired')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download CSV' }).click()
  expect((await download).suggestedFilename()).toBe('road potholes.csv')
  await page.reload()
  await expect(page.locator('.hole')).toHaveCount(found)
  await expect(page.locator('.hole select').first()).toHaveValue('repaired')
  await page.getByRole('link', { name: 'All surveys' }).click()
  await page.getByRole('button', { name: 'Delete road' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('No roads surveyed yet')).toBeVisible()
})

test('a file that is not a video is explained', async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, body: 'no API here' }))
  await page.goto('/')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Upload your video' }).first().click()
  await (await chooser).setFiles(video)
  await expect(page.getByText('This browser cannot play that kind of video')).toBeVisible()
})

test('a video picked first is uploaded after registering with a code, and signing out leaves', async ({ page }) => {
  const user = { id: 1, email: 'asha@example.com', name: 'Asha', role: 'inspector' }, id = '11111111-2222-4333-8444-555555555555', sent = []
  const survey = { id, name: 'my road', status: 'queued', stage: 'Waiting for a free detector', progress: 0, fps: 0, created: '2026-01-01T00:00:00Z', owner: user, counts: { total: 0, high: 0, medium: 0, low: 0 } }
  let signedIn = false, uploads = 0
  await page.route('**/api/**', (route) => {
    const r = route.request(), path = new URL(r.url()).pathname.slice(4), reply = (json, status = 200) => route.fulfill({ json, status })
    if (path === '/session') return reply({ user: signedIn ? user : null, max_upload_mb: 500 })
    if (path === '/code') { sent.push(r.postDataJSON()); return reply({ sent: true, wait: 60 }) }
    if (path === '/verify') { signedIn = r.postDataJSON().code === '123456'; return signedIn ? reply({ user }, 201) : reply({ error: 'That code is wrong or has expired.' }, 401) }
    if (path === '/logout') { signedIn = false; return reply({ ok: true }) }
    if (path === '/surveys' && r.method() === 'POST') { uploads++; return reply(survey, 201) }
    if (path === '/surveys') return reply({ items: uploads ? [survey] : [], next: null })
    if (path === `/surveys/${id}`) return reply(survey)
    return reply({ error: 'Not here' }, 401)
  })
  await page.goto('/')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Upload your video' }).first().click()
  await (await chooser).setFiles(video)
  await page.getByLabel('Name').fill('Asha')
  await page.getByLabel('Email').fill(user.email)
  await page.getByRole('button', { name: 'Email me a code' }).click()
  await page.getByLabel('Code').pressSequentially('111111')
  await expect(page.getByRole('alert')).toHaveText('That code is wrong or has expired.')
  await expect(page.getByRole('button', { name: /Send another in/ })).toBeDisabled()
  await page.getByLabel('Code').pressSequentially('123456')
  await expect(page).toHaveURL(new RegExp(`/surveys/${id}$`))
  expect([uploads, sent]).toEqual([1, [{ name: 'Asha', email: user.email }]])
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Register' })).toBeVisible()
})
