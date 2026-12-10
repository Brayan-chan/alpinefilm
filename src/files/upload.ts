// A server chunkSize is a maximum, not a required size. Keep requests bounded
// on tethered/mobile links without changing the backend's global configuration.
export function uploadChunkBytes(
  serverMaximum: number,
  remaining: number,
): number {
  if (
    !Number.isSafeInteger(serverMaximum) ||
    serverMaximum <= 0 ||
    !Number.isSafeInteger(remaining) ||
    remaining <= 0
  )
    throw new Error("El servidor devolvió un tamaño de subida inválido.");
  return Math.min(serverMaximum, remaining, 1024 * 1024);
}
export function resumeUploadOffset(
  upload: {
    fileName: string;
    fileSize: number;
    offset: number;
    status: string;
  },
  file: { name: string; size: number },
): number {
  if (upload.fileName !== file.name || upload.fileSize !== file.size)
    throw new Error(
      "Selecciona el mismo archivo, con el mismo nombre y tamaño.",
    );
  if (upload.status !== "pending")
    throw new Error(
      "La subida ya está procesándose o terminó. Actualiza su estado.",
    );
  if (
    !Number.isSafeInteger(upload.offset) ||
    upload.offset < 0 ||
    upload.offset > file.size
  )
    throw new Error("El servidor devolvió una posición de subida inválida.");
  return upload.offset;
}
