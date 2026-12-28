// What the page on screen offers the road guide: a description of itself, things to do, and a video to watch.
import { useEffect, useRef } from 'react'
import { SAMPLE, getPotholes, getSurvey, onDevice } from './api.js'
import { road } from './facts.js'

const offers = new Set()
export function useOffer(offer, on = true) {
  const now = useRef(offer)
  now.current = offer
  useEffect(() => {
    if (!on) return
    offers.add(now)
    return () => offers.delete(now)
  }, [on])
}
export const describe = () => Object.assign({}, ...[...offers].map((o) => o.current.describe?.()))
export const video = () => [...offers].map((o) => o.current.video?.current).find(Boolean)
const find = (name) => [...offers].map((o) => o.current.actions?.[name]).find(Boolean)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(test, ms = 6000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = test(); if (v) return v }
}

const HOME = { get surveys() { return onDevice() ? '/surveys' : '/' } }
const PAGES = { sample: '/sample', people: '/people', system: '/system' }
const named = (path) => path === HOME.surveys ? 'surveys' : path === '/' ? 'the opening page' : Object.keys(PAGES).find((k) => PAGES[k] === path) || (path.startsWith('/surveys/') ? 'one survey' : 'unknown page')
const screen = () => ({ page: named(location.pathname), ...describe() })

// The sample road is not in anyone's surveys, so its details come from the page.
const seen = async () => {
  const now = screen()
  if (now.page !== 'sample') return now
  const holes = []
  for (let cursor = 0; cursor != null;) { const p = await getPotholes(SAMPLE, { cursor }); holes.push(...p.items); cursor = p.next }
  const { survey_id: _, added: __, ...survey } = road(await getSurvey(SAMPLE), holes)
  return { ...now, survey }
}

// Runs one tool for the guide and says what happened, so it never claims something that did not work.
export async function act(name, a, { go, spray, role }) {
  if (name === 'what_is_on_screen') return seen()
  if (name === 'open_page') {
    const to = PAGES[a.page] || HOME[a.page]
    if (!to) return { error: 'there is no such page' }
    if (['people', 'system'].includes(a.page) && role !== 'admin') return { error: onDevice() ? 'this site does not have that page' : 'only admins can open that page' }
    go(to); await sleep(900)
    return seen()
  }
  if (name === 'open_survey') {
    if (!/^[0-9a-f-]{36}$/.test(a.survey_id)) return { error: 'use an id from list_surveys' }
    go(`/surveys/${a.survey_id}`)
    return (await until(() => describe().survey_id === a.survey_id)) ? screen() : { error: 'the survey did not open' }
  }
  if (name === 'point_at') return (await spray(a.target)) ? 'done' : { error: 'that is not on this page', ...screen() }
  const action = await until(() => find(name), 5000)
  return action ? (await action(a)) || 'done' : { error: 'that does not work on this page', ...screen() }
}
