"use client";
// Behaviour for the DaveUpN.html homepage, ported from the design's scripts:
// scroll reveal and counters, the progress bar, the interactive Home screen in
// the hero, the scrolling story, the mixer, Academy and Library previews, and
// the monthly/yearly price switch. Plus, for people already signed in, buttons
// that open the app. Light or dark follows html[data-site-theme] (lib/theme).
import { useEffect } from "react";
import { nextStep, useSession } from "@/lib/session";

const qsa = (root: ParentNode, sel: string): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(sel));

export function HomeScripts() {
  const { me, loading } = useSession();

  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".dvh");
    if (!root) return;
    const ac = new AbortController();
    const on = { signal: ac.signal } as const;
    const passive = { signal: ac.signal, passive: true } as const;
    const timers: Array<ReturnType<typeof setInterval>> = [];
    const observers: IntersectionObserver[] = [];
    const rm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = matchMedia("(pointer:fine)").matches;
    const d = document;

    // ---- Reveal on scroll, counting numbers, progress bar, header shadow, hero tilt ----
    root.classList.add("js");
    const sel =
      ".swap,.hl,.prem .pt,.prem .pp,.sec h2,.sec .eyebrow,.sec .lead,.tile,.plan,.steps li,.who,.scene,.area,.toggle,.cmp,.addon,.faq details,.qwrap,.gen div,.mult svg,.cta h2,.cta .sub,.cta .cta-row";
    const els = qsa(root, sel);
    els.forEach((e) => {
      e.classList.add("rv");
      const sib = e.parentElement ? Array.prototype.indexOf.call(e.parentElement.children, e) : 0;
      e.style.setProperty("--d", `${Math.min(sib, 6) * 0.08}s`);
    });
    const count = (el: Element) => {
      const t = el.getAttribute("data-to");
      if (!t) return;
      const n = parseInt(t.replace(/,/g, ""), 10);
      let st: number | null = null;
      const f = (ts: number) => {
        if (st === null) st = ts;
        const p = Math.min((ts - st) / 1400, 1);
        el.textContent = Math.round(n * (1 - Math.pow(1 - p, 3))).toLocaleString("en-US");
        if (p < 1) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    };
    qsa(root, ".gen b").forEach((b) => b.getAttribute("data-to") ?? b.setAttribute("data-to", b.textContent ?? ""));
    if ("IntersectionObserver" in window && !rm) {
      const io = new IntersectionObserver(
        (en) =>
          en.forEach((x) => {
            if (!x.isIntersecting) return;
            x.target.classList.add("in");
            const c = x.target.querySelector("[data-to]");
            if (x.target.hasAttribute("data-to")) count(x.target);
            else if (c) count(c);
            io.unobserve(x.target);
          }),
        { threshold: 0.15, rootMargin: "0px 0px -6% 0px" },
      );
      els.forEach((e) => io.observe(e));
      observers.push(io);
    } else els.forEach((e) => e.classList.add("in"));

    const nav = root.querySelector<HTMLElement>(".nav");
    const prog = root.querySelector<HTMLElement>("#prog");
    const onScrollBar = () => {
      const y = window.scrollY || 0;
      const h = d.documentElement.scrollHeight - innerHeight;
      nav?.classList.toggle("sc", y > 8);
      if (prog) prog.style.transform = `scaleX(${h > 0 ? y / h : 0})`;
    };
    window.addEventListener("scroll", onScrollBar, passive);
    onScrollBar();

    const hero = root.querySelector<HTMLElement>(".hero");
    const ph = root.querySelector<HTMLElement>(".hph");
    if (hero && !rm && fine) {
      hero.addEventListener(
        "pointermove",
        (e) => {
          const r = hero.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width;
          const y = (e.clientY - r.top) / r.height;
          hero.style.setProperty("--mx", `${x * 100}%`);
          hero.style.setProperty("--my", `${y * 100}%`);
          if (ph) {
            ph.style.setProperty("--ry", `${(x - 0.5) * 12}deg`);
            ph.style.setProperty("--rx", `${(0.5 - y) * 8}deg`);
          }
        },
        on,
      );
      hero.addEventListener(
        "pointerleave",
        () => {
          ph?.style.setProperty("--ry", "0deg");
          ph?.style.setProperty("--rx", "0deg");
        },
        on,
      );
    }

    // ---- The scrolling story: the phone shows the step in view ----
    const steps = qsa(root, ".stp");
    const scr = qsa(root, ".sph .scr");
    const setS = (i: number) => {
      steps.forEach((e, k) => e.classList.toggle("on", k === i));
      scr.forEach((e, k) => e.classList.toggle("on", k === i));
    };
    if ("IntersectionObserver" in window && steps.length) {
      const o = new IntersectionObserver((en) => en.forEach((x) => x.isIntersecting && setS(Number(x.target.getAttribute("data-s")))), {
        rootMargin: "-42% 0px -42% 0px",
      });
      steps.forEach((e) => o.observe(e));
      observers.push(o);
    }
    window.addEventListener("scroll", () => hero?.style.setProperty("--sy", String(Math.min(window.scrollY, 700))), passive);
    const ch = qsa(root, "#hch i");
    let ci = 0;
    if (!rm && ch.length) {
      timers.push(
        setInterval(() => {
          ci = (ci + 1) % ch.length;
          ch.forEach((e, k) => e.classList.toggle("on", k === ci));
        }, 2600),
      );
    }
    const hlist = root.querySelector<HTMLElement>("#hlist");
    if (!rm && hlist) {
      timers.push(
        setInterval(() => {
          const r = hlist.lastElementChild as HTMLElement | null;
          if (!r) return;
          hlist.insertBefore(r, hlist.firstChild);
          r.classList.remove("new");
          void r.offsetWidth;
          r.classList.add("new");
        }, 7000),
      );
    }

    // ---- Monthly or yearly prices ----
    const tgs = qsa(root, ".tg");
    const setMode = (mode: string) => {
      qsa(root, "[data-m]").forEach((el) => (el.textContent = el.getAttribute(mode === "y" ? "data-y" : "data-m")));
      tgs.forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-mode") === mode)));
    };
    tgs.forEach((b) => b.addEventListener("click", () => setMode(b.getAttribute("data-mode") ?? "m"), on));

    // ---- The Home screen in the hero: Team and Pitch views, people, quick updates ----
    let hmq: ((i: number) => void) | null = null;
    let hmstop: (() => void) | null = null;
    let hmScroll = false;
    const hm = root.querySelector<HTMLElement>(".hmscr");
    if (hm) {
      const map = hm.querySelector<HTMLElement>(".hm-map")!;
      const avs = qsa(map, ".hm-av");
      const tip = map.querySelector<HTMLElement>(".hm-tip")!;
      const role = ["Department lead", "Team lead", "Mentor", "Member", "Member", "Team lead", "Member", "Member", "Owner"];
      const team = avs.map((a) => ({ l: parseFloat(a.style.left), t: parseFloat(a.style.top), w: parseFloat(a.style.width) }));
      const pit: Array<[number, number]> = [[80, 52], [170, 52], [50, 128], [125, 118], [200, 128], [55, 200], [125, 196], [195, 200], [125, 258]];
      const hideTip = () => {
        tip.classList.remove("on");
        avs.forEach((x) => x.classList.remove("sel"));
      };
      const place = (mode: "p" | "t") => {
        avs.forEach((a, i) => {
          const spot = team[i];
          const p = pit[i];
          const w = spot ? spot.w : 40;
          if (mode === "p" && p) {
            a.style.left = `${p[0] - w / 2}px`;
            a.style.top = `${p[1] - w / 2}px`;
          } else if (spot) {
            a.style.left = `${spot.l}px`;
            a.style.top = `${spot.t}px`;
          }
        });
        hideTip();
      };
      const views = qsa(hm, ".hm-tg span");
      views.forEach((t, k) => {
        t.setAttribute("role", "tab");
        t.tabIndex = 0;
        const go = () => {
          views.forEach((x, j) => x.classList.toggle("on", j === k));
          hm.classList.toggle("pitch", k === 1);
          place(k === 1 ? "p" : "t");
        };
        t.addEventListener("click", go, on);
        t.addEventListener(
          "keydown",
          (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              go();
            }
          },
          on,
        );
      });
      const showTip = (a: HTMLElement) => {
        const i = avs.indexOf(a);
        const mr = map.getBoundingClientRect();
        const ar = a.getBoundingClientRect();
        tip.replaceChildren();
        const b = d.createElement("b");
        b.textContent = a.getAttribute("aria-label");
        const s = d.createElement("small");
        s.textContent = role[i] || "New member";
        tip.append(b, s);
        tip.style.left = `${Math.max(40, Math.min(mr.width - 40, ar.left - mr.left + ar.width / 2))}px`;
        tip.style.top = `${ar.top - mr.top}px`;
        tip.classList.add("on");
        avs.forEach((x) => x.classList.toggle("sel", x === a));
      };
      const bind = (a: HTMLElement) => {
        a.addEventListener("pointerenter", () => showTip(a), on);
        a.addEventListener("focus", () => showTip(a), on);
        a.addEventListener(
          "click",
          (e) => {
            e.stopPropagation();
            showTip(a);
          },
          on,
        );
        a.addEventListener("pointerleave", hideTip, on);
        a.addEventListener("blur", hideTip, on);
      };
      avs.forEach(bind);
      const mm = root.querySelector<HTMLElement>("#hmM");
      let mn = 23;
      const fill = (sl: HTMLElement) => {
        const l = parseFloat(sl.style.left);
        const t = parseFloat(sl.style.top);
        const n = d.createElement("span");
        n.className = "hm-av g new";
        n.tabIndex = 0;
        n.setAttribute("role", "button");
        n.setAttribute("aria-label", "New member");
        n.style.cssText = `left:${l}px;top:${t}px;width:38px;height:38px`;
        n.innerHTML = avs[3]?.innerHTML ?? "";
        n.style.setProperty("--bd", "0s");
        map.insertBefore(n, sl);
        avs.splice(avs.length - 1, 0, n);
        team.splice(team.length - 1, 0, { l, t, w: 38 });
        role.splice(role.length - 1, 0, "Just joined");
        bind(n);
        sl.remove();
        mn++;
        if (mm) mm.textContent = String(mn);
      };
      qsa(map, ".hm-slot").forEach((sl) => {
        sl.addEventListener("click", () => fill(sl), on);
        sl.addEventListener(
          "keydown",
          (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fill(sl);
            }
          },
          on,
        );
      });
      d.addEventListener("click", hideTip, on);
      if (hero && !rm && fine) {
        hero.addEventListener(
          "pointermove",
          (e) => {
            const r = hero.getBoundingClientRect();
            hm.style.setProperty("--px", String(((e.clientX - r.left) / r.width - 0.5) * 2));
            hm.style.setProperty("--py", String(((e.clientY - r.top) / r.height - 0.5) * 2));
          },
          on,
        );
      }
      const big = root.querySelector<HTMLElement>("#hmN");
      if (big && !rm) {
        let t0: number | null = null;
        const f = (ts: number) => {
          if (t0 === null) t0 = ts;
          const p = Math.min((ts - t0) / 1400, 1);
          big.textContent = String(Math.round(1728 * (1 - Math.pow(1 - p, 3))));
          if (p < 1) requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      }
      // Quick updates carousel.
      const qt = hm.querySelector<HTMLElement>(".hm-qt")!;
      const qu = hm.querySelector<HTMLElement>(".hm-qu")!;
      const dots = qsa(hm, ".hm-dots i");
      let qi = 0;
      let timer: ReturnType<typeof setInterval> | null = null;
      const q = (i: number) => {
        const n = qt.children.length;
        qi = (i + n) % n;
        qt.style.transform = `translateX(calc(-1 * ${qi} * (100% + 8px)))`;
        dots.forEach((x, k) => x.classList.toggle("on", k === qi));
      };
      const stop = () => {
        if (timer) clearInterval(timer);
        timer = null;
      };
      const run = () => {
        if (rm || hmScroll) return;
        stop();
        timer = setInterval(() => q(qi + 1), 2800);
      };
      hmq = q;
      hmstop = stop;
      run();
      hm.addEventListener("pointerenter", stop, on);
      hm.addEventListener("pointerleave", run, on);
      let sx: number | null = null;
      qu.addEventListener("pointerdown", (e) => (sx = e.clientX), on);
      window.addEventListener(
        "pointerup",
        (e) => {
          if (sx === null) return;
          const dx = e.clientX - sx;
          sx = null;
          if (Math.abs(dx) > 30) q(qi + (dx < 0 ? 1 : -1));
          else if ((e.target as Element | null)?.closest?.(".hm-qu")) q(qi + 1);
        },
        on,
      );
      ac.signal.addEventListener("abort", stop);
    }

    // ---- Mixer preview ----
    const mx = root.querySelector<HTMLElement>("[data-pv=mx]");
    if (mx) {
      qsa(mx, ".mx-tabs button").forEach((b) =>
        b.addEventListener(
          "click",
          () => {
            qsa(mx, ".mx-tabs button").forEach((x) => x.classList.toggle("on", x === b));
            qsa(mx, ".mx-p").forEach((p) => p.classList.toggle("on", p.getAttribute("data-p") === b.getAttribute("data-t")));
          },
          on,
        ),
      );
      qsa(mx, ".mx-ms button,.mx-r").forEach((b) =>
        b.addEventListener("click", () => b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true"), on),
      );
      qsa(mx, ".mx-chips").forEach((g) =>
        g.addEventListener(
          "click",
          (e) => {
            const b = (e.target as Element).closest("button");
            if (!b) return;
            Array.from(g.children).forEach((x) => x.classList.toggle("on", x === b));
          },
          on,
        ),
      );
      qsa(mx, ".mx-fd").forEach((f) => {
        f.style.setProperty("--v", f.getAttribute("data-v") ?? "0");
        const set = (e: PointerEvent) => {
          const r = f.getBoundingClientRect();
          f.style.setProperty("--v", String(Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height))));
        };
        let down = false;
        f.addEventListener(
          "pointerdown",
          (e) => {
            down = true;
            f.setPointerCapture(e.pointerId);
            set(e);
          },
          on,
        );
        f.addEventListener("pointermove", (e) => down && set(e), on);
        f.addEventListener("pointerup", () => (down = false), on);
      });
    }

    // ---- Academy preview ----
    const acd = root.querySelector<HTMLElement>("[data-pv=ac]");
    const acT = root.querySelector<HTMLElement>("#acT");
    const acB = root.querySelector<HTMLElement>("#acB");
    const acR = root.querySelector<HTMLElement>("#acR");
    if (acd && acT && acB && acR) {
      const st = qsa(acd, ".ac-s");
      const left = () => st.filter((x) => x.getAttribute("data-done") !== "1");
      const upd = () => {
        const tot = st.length;
        const n = tot - left().length;
        const nx = left()[0];
        st.forEach((x) => x.classList.toggle("nx", x === nx));
        acT.textContent = n === tot ? `All ${tot} steps done · Course complete` : `${n} of ${tot} steps · About ${(tot - n) * 9} minutes left`;
        acB.style.width = `${(n / tot) * 100}%`;
        acR.textContent = nx ? `Resume: ${nx.querySelector("b")?.textContent ?? ""}` : "Course complete";
      };
      st.forEach((x) =>
        x.addEventListener(
          "click",
          () => {
            x.setAttribute("data-done", x.getAttribute("data-done") === "1" ? "0" : "1");
            upd();
          },
          on,
        ),
      );
      acR.addEventListener(
        "click",
        () => {
          const nx = left()[0];
          if (nx) {
            nx.setAttribute("data-done", "1");
            upd();
          }
        },
        on,
      );
      upd();
    }

    // ---- Library preview ----
    const lb = root.querySelector<HTMLElement>("[data-pv=lb]");
    const lbQ = root.querySelector<HTMLInputElement>("#lbQ");
    if (lb && lbQ) {
      const items = qsa(lb, ".lb-i");
      const fb = qsa(root, "#lbF button");
      let mode = "all";
      const filt = () => {
        const q = lbQ.value.trim().toLowerCase();
        items.forEach((i) => {
          const paid = i.getAttribute("data-paid") === "1";
          const ok = (mode === "all" || (mode === "paid" ? paid : !paid)) && (!q || (i.getAttribute("data-t") ?? "").includes(q));
          i.hidden = !ok;
        });
      };
      fb.forEach((b) =>
        b.addEventListener(
          "click",
          () => {
            mode = b.getAttribute("data-f") ?? "all";
            fb.forEach((x) => x.classList.toggle("on", x === b));
            filt();
          },
          on,
        ),
      );
      lbQ.addEventListener("input", filt, on);
      items.forEach((i) => {
        if (i.getAttribute("data-paid") !== "1") return;
        i.addEventListener(
          "click",
          () => {
            const b = i.querySelector<HTMLElement>(".lb-b");
            if (!b) return;
            const own = i.classList.toggle("own");
            if (!i.hasAttribute("data-pr")) i.setAttribute("data-pr", b.textContent ?? "");
            b.textContent = own ? "Owned" : i.getAttribute("data-pr");
          },
          on,
        );
      });
      lb.querySelector(".lb-p")?.addEventListener("click", (e) => e.preventDefault(), on);
    }

    // ---- Scrolling the hero walks through the Home screen's views ----
    if (hero && hm && !rm) {
      const views = qsa(hm, ".hm-tg span");
      const f1 = root.querySelector<HTMLElement>(".f1");
      const f2 = root.querySelector<HTMLElement>(".f2");
      const T: Array<[string, string]> = [
        ["Tunde joined Sales team", "Faith up 4 points"],
        ["Game Mode: Pitch view", "9 players on the field"],
        ["Weekly standup in 5 min", "3 tasks due today"],
      ];
      let stage = -1;
      let last = -1;
      const setF = (el: HTMLElement | null, t: string) => {
        if (!el) return;
        el.classList.add("sw");
        setTimeout(() => {
          if (el.lastChild) el.lastChild.textContent = t;
          el.classList.remove("sw");
        }, 180);
      };
      const upd = () => {
        const r = hero.getBoundingClientRect();
        const pin = getComputedStyle((hero.firstElementChild as Element) || hero).position === "sticky";
        const span = pin ? Math.max(1, hero.offsetHeight - innerHeight) : innerHeight * 0.9;
        const p = Math.min(1, Math.max(0, -r.top / span));
        hm.style.setProperty("--sp", p.toFixed(3));
        hmScroll = p > 0.02;
        if (hmScroll) hmstop?.();
        const s = p < 0.3 ? 0 : p < 0.72 ? 1 : 2;
        if (s !== stage) {
          stage = s;
          if (p > 0.02 || s > 0) {
            const tg = views[s === 1 ? 1 : 0];
            if (tg && !tg.classList.contains("on")) tg.click();
            setF(f1, T[s]![0]);
            setF(f2, T[s]![1]);
          }
        }
        const qi = Math.min(4, Math.floor(p * 5));
        if (qi !== last && hmq && p > 0.02) {
          last = qi;
          hmq(qi);
        }
      };
      window.addEventListener("scroll", upd, passive);
      window.addEventListener("resize", upd, on);
      upd();
    }

    return () => {
      ac.abort();
      timers.forEach(clearInterval);
      observers.forEach((o) => o.disconnect());
      root.classList.remove("js");
    };
  }, []);

  // Signed in already: plan buttons go to billing for administrators, or to
  // creating an organization (then billing) for everyone else.
  useEffect(() => {
    if (loading || !me) return;
    const admin = !!me.membership?.isAdmin && me.membership.status === "approved";
    document.querySelectorAll<HTMLAnchorElement>(".dvh a[data-plan]").forEach((a) => {
      const plan = a.dataset.plan!;
      if (plan === "basic") a.href = admin ? "/admin/billing" : nextStep(me);
      else a.href = admin ? `/admin/billing/change?plan=${plan}` : `/register-church?plan=${plan}`;
    });
  }, [me, loading]);

  // Signed in already: the header's buttons open the app instead.
  useEffect(() => {
    if (loading || !me) return;
    const nav = document.querySelector<HTMLElement>(".dvh header.nav");
    if (!nav) return;
    nav.querySelectorAll<HTMLAnchorElement>('a[href="/signin"]').forEach((a) => (a.style.display = "none"));
    nav.querySelectorAll<HTMLAnchorElement>('a[href="/signup"]').forEach((a) => {
      a.href = nextStep(me);
      a.textContent = "Open DaveUp";
    });
  }, [me, loading]);

  return null;
}
