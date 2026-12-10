import test from "node:test";
import assert from "node:assert/strict";
import { uploadChunkBytes, resumeUploadOffset } from "../src/files/upload.ts";
test("fragmentos respetan el máximo del servidor y limitan cada petición a 1 MiB", () => {
  assert.equal(uploadChunkBytes(8 * 1024 ** 2, 20 * 1024 ** 2), 1024 ** 2);
  assert.equal(uploadChunkBytes(4096, 10000), 4096);
  assert.equal(uploadChunkBytes(8 * 1024 ** 2, 17), 17);
  assert.throws(() => uploadChunkBytes(0, 17));
});
test("reanuda desde el offset confirmado después de una respuesta perdida", () => {
  const file = { name: "capitulo.mkv.mp4", size: 5000 };
  assert.equal(
    resumeUploadOffset(
      { fileName: file.name, fileSize: 5000, offset: 4096, status: "pending" },
      file,
    ),
    4096,
  );
  assert.throws(() =>
    resumeUploadOffset(
      { fileName: file.name, fileSize: 5000, offset: 5001, status: "pending" },
      file,
    ),
  );
  assert.throws(() =>
    resumeUploadOffset(
      {
        fileName: file.name,
        fileSize: 5000,
        offset: 5000,
        status: "finalizing",
      },
      file,
    ),
  );
  assert.throws(() =>
    resumeUploadOffset(
      { fileName: "otro.mp4", fileSize: 5000, offset: 0, status: "pending" },
      file,
    ),
  );
});
