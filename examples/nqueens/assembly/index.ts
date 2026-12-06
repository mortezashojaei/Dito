// N-Queens: place n queens on an n×n board so that none attack each other.
// Dito ABI: alloc(len) -> ptr; verify(paramsPtr, paramsLen, inputPtr, inputLen) -> i64.
// Params arrive as canonical JSON such as {"n":"8"}. The input lists, row by row, each queen's column: "0 4 7 5 2 6 1 3".
// A result >= 0 accepts (the score); a negative result rejects.

export function alloc(len: i32): i32 {
  return heap.alloc(len) as i32;
}

const MAX_N = 64;

function firstNumber(ptr: i32, len: i32): i32 {
  let value = -1;
  for (let i = 0; i < len; i++) {
    const c = load<u8>(ptr + i);
    if (c >= 48 && c <= 57) {
      value = (value < 0 ? 0 : value * 10) + (c - 48);
      if (value > 10000) return -1;
    } else if (value >= 0) {
      return value;
    }
  }
  return value;
}

export function verify(paramsPtr: i32, paramsLen: i32, inputPtr: i32, inputLen: i32): i64 {
  const n = firstNumber(paramsPtr, paramsLen);
  if (n < 1 || n > MAX_N) return -1;

  const columns = new StaticArray<i32>(MAX_N);
  let count = 0;
  let value = -1;
  for (let i = 0; i <= inputLen; i++) {
    const c: u32 = i < inputLen ? load<u8>(inputPtr + i) : 32;
    if (c >= 48 && c <= 57) {
      value = (value < 0 ? 0 : value * 10) + (c - 48);
      if (value >= n) return -2;
    } else if (c == 32 || c == 44 || c == 10 || c == 13 || c == 9) {
      if (value >= 0) {
        if (count >= n) return -3;
        columns[count++] = value;
        value = -1;
      }
    } else {
      return -4;
    }
  }
  if (count != n) return -3;

  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const ca = columns[a];
      const cb = columns[b];
      if (ca == cb) return -5;
      if (abs<i32>(ca - cb) == b - a) return -6;
    }
  }
  return 0;
}
