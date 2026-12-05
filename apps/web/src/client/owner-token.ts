function storageKey(id: string): string {
  return `dito.owner.${id}`;
}

export function saveOwnerToken(id: string, token: string): boolean {
  try {
    localStorage.setItem(storageKey(id), token);
    return true;
  } catch {
    return false;
  }
}

export function readOwnerToken(id: string): string | null {
  try {
    return localStorage.getItem(storageKey(id)) ?? localStorage.getItem(`dito.edit.${id}`);
  } catch {
    return null;
  }
}
