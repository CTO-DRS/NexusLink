// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.

// ping endpoint — client measures RTT via Date.now() delta
export async function GET() {
  return Response.json(
    { pong: true, t: Date.now() },
    { headers: { "Cache-Control": "no-store" } },
  )
}
