/** Helpers de transporte — leitura do stream NDJSON portada de `web/app.js`. */

export async function readNdjson<T>(response: Response, onEvent: (event: T) => void) {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line) as T)
    if (done) break
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer) as T)
}

export async function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}
