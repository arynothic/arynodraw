import type { BoardIdentity } from '@aryno/types';

const accountKey = 'aryno:account';
const boardKey = (user: string, board: string) => `aryno:board:${user}:${board}`;
export const accountId = () => localStorage.getItem(accountKey);
export const storeAccount = (user: string) => localStorage.setItem(accountKey, user);
export const documentKey = (user: string, board: string, role: BoardIdentity["role"]) =>
  `${boardKey(user, board)}:${role === "VIEWER" ? "view" : "edit"}`;

export function rememberBoard(user: string, board: BoardIdentity) {
  try { localStorage.setItem(boardKey(user, board.id), JSON.stringify(board)); } catch { /* Storage can be unavailable. */ }
}
export function cachedBoards(user: string): BoardIdentity[] {
  const prefix = `aryno:board:${user}:`;
  return Object.keys(localStorage).filter((key) => key.startsWith(prefix)).flatMap((key) => {
    try { const data = JSON.parse(localStorage.getItem(key) ?? 'null') as BoardIdentity | null; return data ? [data] : []; }
    catch { return []; }
  });
}

export function forgetBoard(user: string, board: string) {
  try {
    localStorage.removeItem(boardKey(user, board));
    if (typeof indexedDB !== 'undefined') {
      indexedDB.deleteDatabase(documentKey(user, board, 'EDITOR'));
      indexedDB.deleteDatabase(documentKey(user, board, 'VIEWER'));
    }
  } catch { /* Storage can be unavailable. */ }
}
export async function clearAccountCache() {
  const user = accountId();
  localStorage.removeItem(accountKey);
  if (user) for (const board of cachedBoards(user)) forgetBoard(user, board.id);
}
