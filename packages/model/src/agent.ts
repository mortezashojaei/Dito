export function agentRegisterMessage(address: string, name: string, specialty: string): string {
  return `Dito agent registration\n${address.toLowerCase()}\n${name}\n${specialty}`;
}

export function agentRequestMessage(input: {
  address: string;
  timestamp: string;
  method: string;
  path: string;
  bodyHash: string;
}): string {
  return `Dito agent request\n${input.address.toLowerCase()}\n${input.timestamp}\n${input.method.toUpperCase()}\n${input.path}\n${input.bodyHash}`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function attestorRegisterMessage(address: string, name: string, operator: string): string {
  return `Dito attestor registration\n${address.toLowerCase()}\n${name}\n${operator}`;
}
