"use client";
// The King James Bible: books, chapters and the reader. Text is served from
// /bible/kjv (public domain), one file per book, kept by the browser's cache.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BIBLE_BOOKS, NEW_TESTAMENT, OLD_TESTAMENT, bookBySlug, stepChapter } from "@daveup/shared";
import { Box, Btn, Go, Loading, Root, Sub } from "./kit";

const PLACE = "daveup.bible.place";
const SIZE = "daveup.bible.size";
const books = new Map<string, string[][]>();
const href = (slug: string, chapter: number) => `/resources/bible/${slug}/${chapter}`;

function useBook(slug: string) {
  const [text, setText] = useState<string[][] | null>(books.get(slug) ?? null);
  const [failed, setFailed] = useState(false);
  const [n, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    setText(books.get(slug) ?? null);
    if (books.has(slug)) return;
    fetch(`/bible/kjv/${slug}.json`, { cache: "force-cache" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: string[][]) => {
        books.set(slug, b);
        if (live) setText(b);
      })
      .catch(() => live && setFailed(true));
    return () => void (live = false);
  }, [slug, n]);
  return { text, failed, retry: () => retry((x) => x + 1) };
}

/** /resources/bible: where you stopped reading, or John 1. */
export function BibleHome() {
  const [at, setAt] = useState<[string, number] | null>(null);
  useEffect(() => {
    const [slug, ch] = (localStorage.getItem(PLACE) ?? "").split("/");
    const book = bookBySlug(slug ?? "");
    setAt(book && Number(ch) >= 1 && Number(ch) <= book.chapters ? [book.slug, Number(ch)] : ["john", 1]);
  }, []);
  return at ? <BibleReader slug={at[0]} chapter={at[1]} /> : <Root tab="bible"><Loading /></Root>;
}

export function BibleReader({ slug, chapter }: { slug: string; chapter: number }) {
  const book = bookBySlug(slug) ?? BIBLE_BOOKS[0]!;
  const { text, failed, retry } = useBook(book.slug);
  const [fs, setFs] = useState(17);
  const hit = Number(useSearchParams().get("v") ?? 0);
  const target = useRef<HTMLParagraphElement>(null);
  useEffect(() => setFs(Number(localStorage.getItem(SIZE)) || 17), []);
  useEffect(() => localStorage.setItem(PLACE, `${book.slug}/${chapter}`), [book.slug, chapter]);
  useEffect(() => {
    if (text && hit) target.current?.scrollIntoView({ block: "center" });
  }, [text, hit]);
  const size = (by: number) => {
    const next = Math.min(25, Math.max(14, fs + by));
    setFs(next);
    localStorage.setItem(SIZE, String(next));
  };
  const prev = stepChapter(book.slug, chapter, -1);
  const next = stepChapter(book.slug, chapter, 1);
  const name = (p: { slug: string; chapter: number }) => `${bookBySlug(p.slug)!.name} ${p.chapter}`;
  return (
    <Root tab="bible">
      <div className="rs-biblebar">
        <Link href="/resources/bible/books">{book.name} {chapter} · KJV</Link>
        <button type="button" aria-label="Smaller text" onClick={() => size(-2)}>A−</button>
        <button type="button" aria-label="Larger text" onClick={() => size(2)}>A+</button>
      </div>
      {failed ? (
        <>
          <Box>
            <div className="rs-lead">This book could not load</div>
            <div className="rs-mut">Books you have opened before may still open without internet.</div>
          </Box>
          <Btn onClick={retry}>Try again</Btn>
        </>
      ) : !text ? (
        <Loading />
      ) : (
        <>
          <div className="rs-chapter" style={{ fontSize: fs }} aria-label={`${book.name} chapter ${chapter}`}>
            {(text[chapter - 1] ?? []).map((t, i) => (
              <p key={i} ref={i + 1 === hit ? target : undefined} className={i + 1 === hit ? "hit" : undefined}>
                <sup>{i + 1}</sup> {t}
              </p>
            ))}
          </div>
          <div className="rs-g2">
            {prev ? <Go href={href(prev.slug, prev.chapter)} kind="line">{name(prev)}</Go> : <span />}
            {next && <Go href={href(next.slug, next.chapter)}>{name(next)}</Go>}
          </div>
          <div className="rs-sm" style={{ textAlign: "center" }}>King James Version. Public domain.</div>
        </>
      )}
    </Root>
  );
}

export function BibleBooks() {
  const list = (title: string, items: typeof BIBLE_BOOKS) => (
    <>
      <h2>{title}</h2>
      <div className="rs-g2">
        {items.map((b) => (
          <Link key={b.slug} className="rs-cell" href={`/resources/bible/${b.slug}`}>{b.name}</Link>
        ))}
      </div>
    </>
  );
  return (
    <Sub back="/resources/bible" eyebrow="KJV" title="Books">
      {list("Old Testament", OLD_TESTAMENT)}
      {list("New Testament", NEW_TESTAMENT)}
    </Sub>
  );
}

export function BibleChapters({ slug }: { slug: string }) {
  const book = bookBySlug(slug) ?? BIBLE_BOOKS[0]!;
  const [at, setAt] = useState("");
  useEffect(() => setAt(localStorage.getItem(PLACE) ?? ""), []);
  return (
    <Sub back="/resources/bible/books" eyebrow="Choose a chapter" title={book.name}>
      <div className="rs-g5">
        {Array.from({ length: book.chapters }, (_, i) => i + 1).map((c) => (
          <Link key={c} className="rs-cell ch" href={href(book.slug, c)} aria-current={at === `${book.slug}/${c}` ? "true" : undefined}>{c}</Link>
        ))}
      </div>
    </Sub>
  );
}
