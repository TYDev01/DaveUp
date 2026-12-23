"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ORG_TYPE_INFO, csvRows, plural, type DepartmentDto, type OrgSetupDto } from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { Button, Card, ErrorText, H1, Loading, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { readText } from "@/lib/files";
import { useGuard } from "@/lib/session";

const splitList = (s: string) =>
  s
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

/** Reads a CSV with a "type" and a "name" column. Rows are departments or cells, in any of the organization types' words. */
function readCsv(text: string, deptWords: string[], cellWords: string[]): { departments: string[]; cells: string[]; ignored: number } {
  const rows = csvRows(text);
  const header = (rows[0] ?? []).map((h) => h.toLowerCase());
  let typeCol = header.indexOf("type");
  let nameCol = header.indexOf("name");
  let body = rows.slice(1);
  if (typeCol < 0 || nameCol < 0) {
    // No header: the first two columns are type and name.
    typeCol = 0;
    nameCol = 1;
    body = rows;
  }
  const departments: string[] = [];
  const cells: string[] = [];
  let ignored = 0;
  for (const c of body) {
    const type = (c[typeCol] ?? "").toLowerCase().replace(/s$/, "");
    const name = (c[nameCol] ?? "").slice(0, 60);
    if (!name) continue;
    if (deptWords.includes(type)) departments.push(name);
    else if (cellWords.includes(type)) cells.push(name);
    else ignored++;
  }
  return { departments, cells, ignored };
}

const DEPT_WORDS = ["department", ...Object.values(ORG_TYPE_INFO).map((t) => t.words.department.toLowerCase())];
const CELL_WORDS = ["cell", "house fellowship", "fellowship", "zone", ...Object.values(ORG_TYPE_INFO).map((t) => t.words.cell.toLowerCase())];

/** "How is your organization organised?": departments, cells by zone, or a spreadsheet. */
export default function Structure() {
  const router = useRouter();
  const { ready } = useGuard("admin");
  const setup = useApi<OrgSetupDto>(ready ? "/admin/setup" : null);
  const [newDept, setNewDept] = useState("");
  const [adding, setAdding] = useState(false);
  const [byZone, setByZone] = useState(false);
  const [zones, setZones] = useState("");
  const [imported, setImported] = useState<{ file: string; departments: string[]; cells: string[]; ignored: number } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const { busy, error, setError, run } = useAction();

  if (!ready || setup.loading) return <Loading />;
  const s = setup.data;
  if (!s) return <ConsoleScreen narrow><ErrorText>{setup.error?.message}</ErrorText></ConsoleScreen>;
  const w = ORG_TYPE_INFO[s.orgType].words;
  const depts = plural(w.department);
  const cellsWord = plural(w.cell);

  const setDepartments = (departments: DepartmentDto[]) => setup.setData({ ...s, departments });

  const addDept = () =>
    run(async () => {
      const name = newDept.trim();
      if (!name) return;
      const d = await api<DepartmentDto>("/admin/departments", { method: "POST", body: { name } });
      setDepartments([...s.departments, d].sort((a, b) => a.name.localeCompare(b.name)));
      setNewDept("");
    });

  const removeDept = (d: DepartmentDto) =>
    run(async () => {
      await api(`/admin/departments/${d.id}`, { method: "DELETE" });
      setDepartments(s.departments.filter((x) => x.id !== d.id));
    });

  const onFile = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!/\.(csv|txt)$/i.test(f.name)) {
      setError("Save the spreadsheet as CSV first (File, Download or Save as, CSV), then upload that file.");
      return;
    }
    const r = readCsv(await readText(f), DEPT_WORDS, CELL_WORDS);
    if (r.departments.length + r.cells.length === 0) {
      setError(`No ${depts.toLowerCase()} or ${cellsWord.toLowerCase()} found. Use the template: a "type" column (${w.department.toLowerCase()} or ${w.cell.toLowerCase()}) and a "name" column.`);
      return;
    }
    setImported({ file: f.name, ...r });
  };

  const template = () => {
    const csv = `type,name\n${w.department.toLowerCase()},Ushering\n${w.department.toLowerCase()},Media\n${w.cell.toLowerCase()},Uyo Central\n${w.cell.toLowerCase()},Aka Road\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "daveup-structure-template.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const zoneList = byZone ? splitList(zones) : [];
  const pending = {
    departments: imported?.departments ?? [],
    cells: [...zoneList, ...(imported?.cells ?? [])],
  };
  const hasPending = pending.departments.length + pending.cells.length > 0;

  const save = () =>
    run(async () => {
      if (!hasPending) {
        router.push("/admin/setup");
        return;
      }
      const r = await api<{ departmentsAdded: number; cellsAdded: number; skipped: number }>("/admin/setup/structure", { method: "POST", body: pending });
      const parts = [`${r.departmentsAdded} ${r.departmentsAdded === 1 ? w.department.toLowerCase() : depts.toLowerCase()}`, `${r.cellsAdded} ${r.cellsAdded === 1 ? w.cell.toLowerCase() : cellsWord.toLowerCase()}`];
      setSaved(`Added ${parts.join(" and ")}${r.skipped ? `. ${r.skipped} already there, so skipped` : ""}.`);
      setZones("");
      setByZone(false);
      setImported(null);
      if (file.current) file.current.value = "";
      await setup.reload();
    });

  return (
    <ConsoleScreen narrow>
      <TopBar back="/admin/setup" title={`${depts} and ${cellsWord.toLowerCase()}`} />
      <H1 sub={`Add ${depts.toLowerCase()} and ${cellsWord.toLowerCase()} now, or later. Start with what you have.`}>How is your organization organised?</H1>

      <h2 className="mb-3 text-[17px] font-bold text-ink">{depts}</h2>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {s.departments.map((d) => (
          <span key={d.id} className="inline-flex items-center gap-1.5 rounded-xl bg-ok-soft py-1.5 pl-3 pr-1.5 text-[15px] font-bold text-ok">
            {d.name}
            {d.members > 0 && <span className="font-semibold opacity-75">· {d.members}</span>}
            <button type="button" onClick={() => void removeDept(d)} disabled={busy} aria-label={`Remove ${d.name}`} className="flex h-6 w-6 items-center justify-center rounded-lg hover:bg-ok/15">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </span>
        ))}
        {adding ? (
          <form className="flex items-center gap-2" onSubmit={(e) => (e.preventDefault(), void addDept())}>
            <input className={`${inputClass} !h-10 !w-44 !py-1`} value={newDept} onChange={(e) => setNewDept(e.target.value)} placeholder={`${w.department} name`} maxLength={60} autoFocus aria-label={`${w.department} name`} />
            <Button type="submit" disabled={busy || !newDept.trim()} className="!h-10 !w-auto !min-h-0 !px-4">
              Add
            </Button>
            <button type="button" className="px-2 text-[14px] font-semibold text-ink-muted" onClick={() => (setAdding(false), setNewDept(""))}>
              Done
            </button>
          </form>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 rounded-xl bg-brand-soft px-3 py-1.5 text-[15px] font-bold text-ink hover:bg-brand-soft/80">
            + Add
          </button>
        )}
      </div>

      <h2 className="mb-3 text-[17px] font-bold text-ink">{s.orgType === "church" ? "Cells and house fellowships" : cellsWord}</h2>
      {s.cells > 0 && (
        <p className="mb-3 text-[15px] text-ink-muted">
          You have {s.cells} {s.cells === 1 ? w.cell.toLowerCase() : cellsWord.toLowerCase()}.{" "}
          <Link href="/admin/cells" className="font-semibold text-brand hover:underline">
            Choose leaders and members
          </Link>
        </p>
      )}
      <Card className="mb-6">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-[17px] font-bold text-ink">Create by zone</p>
            <p className="text-[15px] text-ink-muted">One {w.cell.toLowerCase()} for each area, for example Uyo Central, Aka Road, Oron Road, Itam.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={byZone}
            aria-label="Create by zone"
            onClick={() => setByZone((v) => !v)}
            className={`relative mt-1 h-7 w-12 shrink-0 rounded-full transition-colors ${byZone ? "bg-brand" : "bg-surface-line"}`}
          >
            <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-card shadow transition-all ${byZone ? "left-[22px]" : "left-0.5"}`} />
          </button>
        </div>
        {byZone && (
          <div className="mt-4">
            <textarea className={`${inputClass} min-h-[88px] py-3`} value={zones} onChange={(e) => setZones(e.target.value)} placeholder="Uyo Central, Aka Road, Oron Road, Itam" aria-label="Zones, separated by commas" autoFocus />
            <p className="mt-2 text-[14px] text-ink-muted">
              {zoneList.length ? `${zoneList.length} ${zoneList.length === 1 ? w.cell.toLowerCase() : cellsWord.toLowerCase()} to create. ` : "Separate zones with commas or new lines. "}
              You lead them until you choose their leaders.
            </p>
          </div>
        )}
      </Card>

      <h2 className="mb-3 text-[17px] font-bold text-ink">Or bring your list</h2>
      <Card className="mb-4">
        <label className="block cursor-pointer">
          <p className="text-[17px] font-bold text-ink">Upload a spreadsheet</p>
          <p className="text-[15px] text-ink-muted">
            {depts} and {cellsWord.toLowerCase()}, as a CSV file. Download the template first, fill it in, then save it as CSV.
          </p>
          <input ref={file} type="file" accept=".csv,text/csv,.txt" className="mt-3 block w-full text-[14px] text-ink-muted file:mr-3 file:rounded-xl file:border-0 file:bg-brand-soft file:px-4 file:py-2 file:font-bold file:text-ink" onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        <button type="button" onClick={template} className="mt-3 text-[15px] font-semibold text-brand hover:underline">
          Download the template
        </button>
        {imported && (
          <p className="mt-3 rounded-xl bg-surface px-3 py-2 text-[14px] text-ink">
            {imported.file}: {imported.departments.length} {depts.toLowerCase()} and {imported.cells.length} {cellsWord.toLowerCase()} ready to add
            {imported.ignored ? `. ${imported.ignored} rows had another type and will be left out` : ""}.
          </p>
        )}
      </Card>

      <Card tone="dashed" className="mb-6">
        <p className="text-[15px] text-ink-muted">
          The three anchors are separate: a {w.discipler.toLowerCase()}, a {w.department.toLowerCase()} and a {w.cell.toLowerCase()}. A {w.disciple === "Disciple" ? "member" : w.disciple.toLowerCase()} can have all three. Only leaders and the administrator can change this structure.
        </p>
      </Card>

      {saved && <p className="mb-3 rounded-xl bg-ok-soft px-4 py-3 text-[15px] font-semibold text-ok">{saved}</p>}
      <ErrorText>{error}</ErrorText>
      <Button full disabled={busy} onClick={() => void save()}>
        {busy ? "Saving…" : hasPending ? "Save structure" : "Back to setup"}
      </Button>
    </ConsoleScreen>
  );
}
