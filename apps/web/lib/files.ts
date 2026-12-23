/** A text file's words. Spreadsheet programs on Windows often save CSV in an older encoding, not UTF-8. */
export async function readText(f: File): Promise<string> {
  const bytes = await f.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
