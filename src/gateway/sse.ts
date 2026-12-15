const MAX_EVENT_BYTES = 16 << 20;

export async function readSSE(stream: AsyncIterable<Uint8Array>, onEvent: (data: Uint8Array) => Promise<void> | void): Promise<void> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';
  let dataLines: string[] = [];
  let size = 0;
  const dispatch = async (): Promise<void> => {
    if (dataLines.length === 0) return;
    const payload = dataLines.join('\n');
    dataLines = [];
    size = 0;
    await onEvent(encoder.encode(payload));
  };
  const consume = async (line: string): Promise<void> => {
    if (line === '') {
      await dispatch();
      return;
    }
    if (!line.startsWith('data:')) return;
    size += line.length;
    if (size > MAX_EVENT_BYTES) throw new Error('upstream SSE event exceeds 16 MiB');
    dataLines.push(line.slice(5).replace(/^ /, ''));
  };
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      let line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      await consume(line);
      index = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  if (buffer.length > 0) await consume(buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer);
  await dispatch();
}
