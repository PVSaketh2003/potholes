// GET: who is here. POST: they are still here. Both give a signed-in visitor another five minutes.
import { IDLE, endpoint, letIn, person, ready, signedIn } from './_lib.mjs'

export default endpoint(['GET', 'POST'], async (req, res) => {
  const c = await signedIn(req)
  if (c) await letIn(res, c)
  return { user: c && person(c), device: true, mail: ready, assistant: !!c && !!process.env.GEMINI_API_KEY, max_upload_mb: 2000, idle_seconds: IDLE }
})
