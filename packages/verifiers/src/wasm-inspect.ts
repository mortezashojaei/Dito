/**
 * Reads a module's import and export sections without compiling it, so it works where runtime
 * compilation is not allowed (Cloudflare Workers).
 */
export function inspectWasm(bytes: Uint8Array): { imports: number; exports: string[] } | string {
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d || bytes[4] !== 1) return "The module is not valid WebAssembly.";
  let offset = 8;
  const leb = (): number => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (offset >= bytes.length || shift > 28) throw new Error("truncated");
      const byte = bytes[offset++]!;
      result |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result >>> 0;
      shift += 7;
    }
  };
  let imports = 0;
  const exports: string[] = [];
  try {
    while (offset < bytes.length) {
      const id = bytes[offset++]!;
      const size = leb();
      const end = offset + size;
      if (end > bytes.length) return "The module is truncated.";
      if (id === 2) imports = leb();
      if (id === 7) {
        const count = leb();
        for (let index = 0; index < count; index += 1) {
          const length = leb();
          exports.push(new TextDecoder().decode(bytes.subarray(offset, offset + length)));
          offset += length + 1;
          leb();
        }
      }
      offset = end;
    }
  } catch {
    return "The module is not valid WebAssembly.";
  }
  return { imports, exports };
}
