import { describe, expect, it } from "vitest";
import { csvRows, readInviteList } from "./member-invites";

describe("reading a spreadsheet", () => {
  it("handles quotes, line breaks inside cells, separators and Windows line ends", () => {
    expect(csvRows('\uFEFFname,email\r\n"Obi, Ada","a""b@x.com"\r\n\r\n"Two\nlines",c@x.com')).toEqual([["name", "email"], ["Obi, Ada", 'a"b@x.com'], ["Two\nlines", "c@x.com"]]);
    expect(csvRows("Name;Email\nObi, Ada;a@x.com")).toEqual([["Name", "Email"], ["Obi, Ada", "a@x.com"]]);
    expect(csvRows("")).toEqual([]);
  });
});

describe("reading a list of people", () => {
  it("finds columns by their headings, in any order", () => {
    const r = readInviteList("Phone,Department,E-mail,First name,Surname\n0803,Media,ADA@x.com ,Ada,Obi\n0804,,ben@x.com,Ben,");
    expect(r.people).toEqual([{ email: "ada@x.com", fullName: "Ada Obi", department: "Media" }, { email: "ben@x.com", fullName: "Ben" }]);
  });
  it("works without headings", () => {
    expect(readInviteList("Ada Obi, ada@x.com, Media\nben@x.com\nCy Udo <cy@x.com>\nDee, 0803 123 4567, dee@x.com").people).toEqual([
      { email: "ada@x.com", fullName: "Ada Obi", department: "Media" },
      { email: "ben@x.com" },
      { email: "cy@x.com", fullName: "Cy Udo" },
      { email: "dee@x.com", fullName: "Dee" },
    ]);
    expect(readInviteList("ada@x.com, Ben <ben@x.com>, cy@x.com").people.map((p) => p.email)).toEqual(["ada@x.com", "ben@x.com", "cy@x.com"]);
  });
  it("says which rows it could not use, and counts repeats", () => {
    const r = readInviteList("name,email\nAda,ada@x\nBen,\nCy,cy@x.com\nCy again,CY@x.com");
    expect(r.people).toHaveLength(1);
    expect(r.repeated).toBe(1);
    expect(r.problems).toEqual([{ row: 2, text: "Ada, ada@x", why: "The email is not right" }, { row: 3, text: "Ben", why: "No email" }]);
  });
});
