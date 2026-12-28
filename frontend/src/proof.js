// The small puzzle the public site sets before it sends an email. A browser does it in about half a second.
export async function solve(puzzle, bits) {
  const text = new TextEncoder()
  for (let n = 0; ; n += 256) {
    const found = await Promise.all(Array.from({ length: 256 }, async (_, i) => new DataView(await crypto.subtle.digest('SHA-256', text.encode(`${puzzle}:${n + i}`))).getUint32(0) >>> (32 - bits) === 0))
    const i = found.indexOf(true)
    if (i >= 0) return String(n + i)
  }
}
