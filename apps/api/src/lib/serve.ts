// Send a stored file: a short-lived link to object storage, or the bytes
// themselves in local development, with headers that stop it running as a page.
import type { FastifyReply } from "fastify";
import { AppError, notFound } from "./errors";
import { contentDisposition, getStorage, isInlineSafe, isS3, type LocalStorage } from "./storage";

export interface StoredFile { name: string; mime: string; size_bytes: string; storage_key: string }

/** `viewOnly` never offers a download: types a browser cannot show are refused. */
export async function serveFile(reply: FastifyReply, f: StoredFile, inline: boolean, viewOnly = false) {
  const storage = getStorage();
  if (!storage) throw new AppError(503, "FILES_UNAVAILABLE", "File sharing is not set up on this server yet");
  const safe = isInlineSafe(f.mime);
  if (viewOnly && !safe) throw new AppError(403, "VIEW_ONLY", "This file is view only, and this kind cannot be shown here. Ask the organizer to allow downloads.");
  const show = safe && (inline || viewOnly);
  reply.header("cache-control", "private, max-age=300");
  reply.header("x-content-type-options", "nosniff");
  if (isS3(storage)) return reply.redirect(storage.downloadUrl(f.storage_key, f.name, f.mime, show), 302);
  const local = storage as LocalStorage;
  if ((await local.size(f.storage_key)) === null) throw notFound("File not found");
  reply.header("content-type", show ? f.mime : "application/octet-stream");
  reply.header("content-length", String(f.size_bytes));
  reply.header("content-disposition", contentDisposition(f.name, show));
  reply.header("content-security-policy", "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  return reply.send(local.read(f.storage_key));
}
