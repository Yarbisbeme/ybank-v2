/** Hands an .xlsx built in the browser to the person as a download. */
export function saveXlsxBuffer(buffer: ArrayBuffer, fileName: string): void {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** ExcelJS returns a Buffer in Node and an ArrayBuffer in the browser: always an ArrayBuffer. */
export function toArrayBuffer(output: unknown): ArrayBuffer {
  if (output instanceof ArrayBuffer) return output;
  const uint8 = output instanceof Uint8Array ? output : new Uint8Array(output as ArrayBufferLike);
  const copy = new ArrayBuffer(uint8.byteLength);
  new Uint8Array(copy).set(uint8);
  return copy;
}
