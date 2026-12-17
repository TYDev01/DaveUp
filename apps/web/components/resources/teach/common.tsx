"use client";
import { useRef, useState, type ReactNode } from "react";
import type { CourseDto, CourseManageDto, LibraryFileDto, LibraryScope } from "@daveup/shared";
import { uploadLibraryFile } from "@/components/library/kit";
import { ApiError, useApi } from "@/lib/api";
import { Btn, Pending, Sub } from "../kit";

export const T = "/resources/teach";

/** Load the course (or its management view) behind a teaching screen. */
export function WithCourse({ id, title, back = `${T}/${id}`, children }: { id: string; title: string; back?: string; children: (c: CourseDto, set: (c: CourseDto) => void) => ReactNode }) {
  const res = useApi<CourseDto>(`/training/${id}`);
  if (!res.data) return <Sub back={back} title={title}><Pending error={res.error} retry={res.reload} /></Sub>;
  return <>{children(res.data, res.setData)}</>;
}
export function WithManage({ id, title, children }: { id: string; title: string; children: (m: CourseManageDto, reload: () => Promise<void>) => ReactNode }) {
  const res = useApi<CourseManageDto>(`/teach/courses/${id}`);
  if (!res.data) return <Sub back={`${T}/${id}`} title={title}><Pending error={res.error} retry={res.reload} /></Sub>;
  return <>{children(res.data, res.reload)}</>;
}

/** A button that uploads one file, in the design's outline style. */
export function FileBtn({ scope, file, set, accept, children }: { scope: LibraryScope; file: LibraryFileDto | null; set: (f: LibraryFileDto | null) => void; accept?: string; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [p, setP] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setErr("");
    setP(0);
    try {
      set(await uploadLibraryFile(f, scope, setP));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "The upload failed. Please try again.");
    } finally {
      setP(null);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <>
      <input ref={input} type="file" hidden accept={accept} onChange={(e) => void pick(e.target.files?.[0])} />
      <Btn kind="line" disabled={p !== null} onClick={() => input.current?.click()}>
        {p !== null ? `Uploading… ${Math.round(p * 100)}%` : file ? <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{file.name}</span> : children}
      </Btn>
      {file && <button type="button" className="rs-link" onClick={() => set(null)}>Remove file</button>}
      {err && <div role="alert" className="rs-msg bad">{err}</div>}
    </>
  );
}

/** A main button that says what is still needed while it cannot be used. */
export function Save({ ready, busy, need, onClick, children }: { ready: boolean; busy: boolean; need: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="rs-btn" style={{ flexDirection: "column", padding: "8px 12px" }} disabled={!ready || busy} onClick={onClick}>
      {children}
      {!ready && <span style={{ fontSize: 12, fontWeight: 600 }}>{need}</span>}
    </button>
  );
}

export const localIso = (day: string, time: string) => new Date(`${day}T${time}`).toISOString();
export const dayPart = (iso: string) => new Date(iso).toLocaleDateString("en-CA");
export const timePart = (iso: string) => new Date(iso).toTimeString().slice(0, 5);
