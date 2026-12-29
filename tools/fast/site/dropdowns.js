"use strict";
// 12-27: keep dropdown options stable across background updates.
function stableSelectHTML(sel, html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  const signature = root => [...root.children].map(c => c.tagName === "OPTGROUP"
    ? ["group", c.label, c.disabled, signature(c)]
    : c.tagName === "OPTION" ? ["option", c.value, c.disabled, c.hidden] : [c.tagName, c.outerHTML]);
  if (JSON.stringify(signature(sel)) === JSON.stringify(signature(t.content))) {
    const desired = [...t.content.querySelectorAll("option")];
    desired.forEach((o, i) => {
      const current = sel.options[i];
      if (current.textContent !== o.textContent) current.textContent = o.textContent;
      if (current.getAttribute("label") !== o.getAttribute("label")) {
        if (o.hasAttribute("label")) current.setAttribute("label", o.getAttribute("label")); else current.removeAttribute("label");
      }
    });
    let index = -1;
    desired.forEach((o, i) => { if (o.defaultSelected) index = i; });
    if (index < 0) index = desired.findIndex(o => !o.disabled && !(o.parentElement && o.parentElement.disabled));
    if (sel.selectedIndex !== index) sel.selectedIndex = index;
    return;
  }
  sel.innerHTML = html;
}

// Desktop: draw dropdown lists inside the page with an opaque background.
// The original select controls remain the source of values and keep their closed appearance.
(() => {
  const desktop = matchMedia("(hover: hover) and (pointer: fine)");
  let active = null, popup = null, items = [], highlight = -1, typed = "", typedAt = 0;
  let suppressClick = null, lastPointer = "mouse", anchor = null, handledSpace = false;
  const style = document.createElement("style");
  style.id = "wx-dropdown-style";
  style.textContent = "#wx-dropdown{position:fixed;inset:auto;margin:0;padding:4px;box-sizing:border-box;background:#262931;color:#f4f2ee;opacity:1;border:1px solid #7d828c;border-radius:6px;box-shadow:0 6px 20px #0008;z-index:2147483000;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;font:14px Montserrat,system-ui,sans-serif;line-height:1.3;animation:none;transition:none}" +
    "#wx-dropdown .wx-dd-group{padding:7px 10px 3px;color:#b9bdc6;font-size:12px;font-weight:700}" +
    "#wx-dropdown .wx-dd-option{padding:6px 12px 6px 28px;position:relative;cursor:pointer;border-radius:3px;white-space:nowrap;background:#262931;color:#f4f2ee}" +
    "#wx-dropdown .wx-dd-option[aria-selected=true]::before{content:'✓';position:absolute;left:9px}" +
    "#wx-dropdown .wx-dd-option.wx-dd-highlight{background:#2f68c4;color:#fff}" +
    "#wx-dropdown .wx-dd-option[aria-disabled=true]{color:#92959d;cursor:default}";
  document.head.appendChild(style);

  const eligible = el => el instanceof HTMLSelectElement && !el.multiple && el.size <= 1 && !el.disabled && desktop.matches;
  const selectFrom = target => target && target.closest ? target.closest("select") : null;

  // An iframe clips fixed-position elements, so embedded menus open in the outer page.
  let outer = null;
  function outerView() {
    let w = window;
    const chain = [];
    while (w !== w.parent) {
      try {
        const f = w.frameElement;
        if (!f || !w.parent.document.body) break;
        chain.push(f);
        w = w.parent;
      } catch (e) { break; }
    }
    return chain.length ? { w, d: w.document, chain } : null;
  }
  function outerRect(sel, o) {
    const r = sel.getBoundingClientRect();
    let left = r.left, top = r.top, width = r.width, height = r.height;
    for (const f of o.chain) {
      const b = f.getBoundingClientRect();
      const sx = f.offsetWidth && b.width ? b.width / f.offsetWidth : 1;
      const sy = f.offsetHeight && b.height ? b.height / f.offsetHeight : 1;
      left = b.left + (f.clientLeft + left) * sx;
      top = b.top + (f.clientTop + top) * sy;
      width *= sx; height *= sy;
    }
    return { left, top, bottom: top + height, width };
  }

  function close() {
    if (!active) return;
    const sel = active;
    if (outer) {
      const o = outer;
      outer = null;
      if (o.cleanup) o.cleanup();
    }
    active = null;
    sel.removeAttribute("aria-expanded");
    sel.removeAttribute("aria-controls");
    sel.removeAttribute("aria-activedescendant");
    if (popup) popup.remove();
    popup = null; items = []; highlight = -1;
  }
  function mark(i, scroll = true) {
    if (!items[i] || items[i].disabled) return;
    if (items[highlight]) items[highlight].el.classList.remove("wx-dd-highlight");
    highlight = i;
    items[i].el.classList.add("wx-dd-highlight");
    active.setAttribute("aria-activedescendant", items[i].el.id);
    if (scroll) {
      const er = items[i].el.getBoundingClientRect(), pr = popup.getBoundingClientRect();
      if (er.top < pr.top + 4) popup.scrollTop -= pr.top + 4 - er.top;
      else if (er.bottom > pr.bottom - 4) popup.scrollTop += er.bottom - (pr.bottom - 4);
    }
  }
  function open(sel) {
    close();
    if (typeof window.__wxCloseEmbeddedDropdown === "function") window.__wxCloseEmbeddedDropdown();
    active = sel;
    popup = document.createElement("div");
    popup.id = "wx-dropdown";
    popup.setAttribute("role", "listbox");
    const label = sel.getAttribute("aria-label") || (sel.labels && sel.labels[0] ? [...sel.labels[0].childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").trim() : "");
    if (label) popup.setAttribute("aria-label", label);
    let lastGroup = null;
    for (const o of sel.options) {
      if (o.hidden) continue;
      const group = o.parentElement && o.parentElement.tagName === "OPTGROUP" ? o.parentElement : null;
      if (group && group !== lastGroup) {
        const g = document.createElement("div");
        g.className = "wx-dd-group"; g.textContent = group.label; g.setAttribute("role", "presentation");
        popup.appendChild(g);
      }
      lastGroup = group;
      const el = document.createElement("div"), i = items.length;
      const disabled = o.disabled || !!(group && group.disabled);
      el.className = "wx-dd-option"; el.id = "wx-dropdown-option-" + i;
      el.setAttribute("role", "option"); el.setAttribute("aria-selected", String(o.selected));
      if (disabled) el.setAttribute("aria-disabled", "true");
      el.dataset.value = o.value;
      el.textContent = o.label || o.textContent;
      popup.appendChild(el);
      items.push({ el, value: o.value, index: o.index, disabled });
    }
    let host = sel.closest("dialog[open], [popover]") || document.fullscreenElement || document.body;
    if (host === document.body) outer = outerView();
    if (outer) {
      const o = outer, d = o.d;
      host = d.fullscreenElement || d.body;
      if (typeof o.w.__wxCloseEmbeddedDropdown === "function") o.w.__wxCloseEmbeddedDropdown();
      const previousParent = d.getElementById("wx-dropdown");
      if (previousParent && o.w !== window) {
        // Close a menu owned by the outer page before showing this one.
        d.dispatchEvent(new o.w.Event("wx-close-dropdown"));
      }
      if (!d.getElementById("wx-dropdown-style")) {
        const st = d.createElement("style");
        st.id = "wx-dropdown-style";
        st.textContent = style.textContent;
        d.head.appendChild(st);
      }
      const removers = [];
      const on = (target, type, fn, capture = true) => {
        target.addEventListener(type, fn, capture);
        removers.push(() => target.removeEventListener(type, fn, capture));
      };
      const inside = e => popup && popup.contains(e.target);
      for (const f of o.chain) {
        const ad = f.ownerDocument;
        on(ad, "pointerdown", e => { if (active && !inside(e)) close(); });
        on(ad, "scroll", e => {
          if (!active || inside(e)) return;
          const r = outerRect(active, o);
          if (!active.isConnected || !f.isConnected || !o.anchor ||
              Math.abs(r.left - o.anchor.left) > 1 || Math.abs(r.top - o.anchor.top) > 1) close();
        });
        on(f.ownerDocument.defaultView, "resize", () => close(), false);
      }
      on(popup, "mousedown", e => e.preventDefault());
      on(popup, "pointermove", e => {
        const row = e.target.closest(".wx-dd-option");
        if (row) mark(items.findIndex(it => it.el === row), false);
      }, false);
      on(popup, "click", e => {
        e.preventDefault(); e.stopPropagation();
        const row = e.target.closest(".wx-dd-option");
        if (row) choose(items.findIndex(it => it.el === row));
      });
      on(d, "focusin", e => {
        if (active && !inside(e) && e.target !== o.chain[o.chain.length - 1]) close();
      }, false);
      on(window, "pagehide", () => close(), false);
      o.close = () => close();
      o.w.__wxCloseEmbeddedDropdown = o.close;
      o.cleanup = () => {
        for (const remove of removers) remove();
        if (o.w.__wxCloseEmbeddedDropdown === o.close) delete o.w.__wxCloseEmbeddedDropdown;
      };
    }
    host.appendChild(popup);
    if (typeof popup.showPopover === "function") {
      popup.setAttribute("popover", "manual");
      popup.showPopover();
    }
    const r = outer ? outerRect(sel, outer) : sel.getBoundingClientRect(), gap = 3, edge = 8;
    if (outer) outer.anchor = r;
    const viewW = outer ? outer.w.innerWidth : innerWidth, viewH = outer ? outer.w.innerHeight : innerHeight;
    const below = Math.max(0, viewH - r.bottom - gap - edge), above = Math.max(0, r.top - gap - edge);
    popup.style.minWidth = Math.min(r.width, viewW - edge * 2) + "px";
    popup.style.maxWidth = (viewW - edge * 2) + "px";
    const natural = popup.scrollHeight + 2;
    const up = natural > below && above > below;
    const height = Math.min(natural, 600, up ? above : below);
    popup.style.maxHeight = Math.max(40, height) + "px";
    const width = popup.getBoundingClientRect().width;
    popup.style.left = Math.max(edge, Math.min(r.left, viewW - width - edge)) + "px";
    const actual = popup.getBoundingClientRect().height;
    popup.style.top = Math.max(edge, up ? r.top - gap - actual : r.bottom + gap) + "px";
    sel.setAttribute("aria-expanded", "true");
    sel.setAttribute("aria-controls", popup.id);
    sel.focus({ preventScroll: true });
    const ar = sel.getBoundingClientRect(); anchor = { left: ar.left, top: ar.top };
    const selected = items.findIndex(it => it.index === sel.selectedIndex);
    if (selected >= 0) mark(selected);
    else mark(items.findIndex(it => !it.disabled));
  }
  function choose(i) {
    const it = items[i], sel = active;
    if (!it || it.disabled || !sel) return;
    const original = sel.options[it.index];
    const option = original && original.value === it.value ? original : [...sel.options].find(o => o.value === it.value);
    close();
    if (!sel.isConnected || sel.disabled || !option || option.disabled || (option.parentElement && option.parentElement.disabled)) return;
    const changed = sel.value !== option.value;
    sel.focus({ preventScroll: true });
    if (changed) {
      sel.value = option.value;
      sel.dispatchEvent(new Event("input", { bubbles: true }));
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  document.addEventListener("wx-close-dropdown", () => close());
  document.addEventListener("pointerdown", e => {
    lastPointer = e.pointerType || "mouse";
    suppressClick = null;
    const sel = selectFrom(e.target);
    if (popup && popup.contains(e.target)) return;
    if (active && sel !== active) close();
  }, true);
  document.addEventListener("mousedown", e => {
    if (popup && popup.contains(e.target)) { e.preventDefault(); return; }
    const sel = selectFrom(e.target);
    if (e.button !== 0 || e.ctrlKey || !eligible(sel) || lastPointer === "touch") return;
    e.preventDefault();
    suppressClick = sel;
    if (active === sel) close(); else open(sel);
  }, true);
  document.addEventListener("click", e => {
    if (popup && popup.contains(e.target)) {
      e.preventDefault(); e.stopPropagation();
      const row = e.target.closest(".wx-dd-option");
      if (row) choose(items.findIndex(it => it.el === row));
      return;
    }
    const sel = selectFrom(e.target);
    if (sel && suppressClick === sel) {
      suppressClick = null;
      e.preventDefault();
      return;
    }
    suppressClick = null;
    // Clicking a label forwards a trusted click to its select.
    if (eligible(sel) && e.isTrusted && lastPointer !== "touch" && e.button === 0 && !e.ctrlKey) {
      e.preventDefault();
      if (active !== sel) open(sel);
    }
  }, true);
  document.addEventListener("pointermove", e => {
    if (!popup || !popup.contains(e.target)) return;
    const row = e.target.closest(".wx-dd-option");
    if (row) mark(items.findIndex(it => it.el === row), false);
  });
  window.addEventListener("keydown", e => {
    const sel = selectFrom(e.target);
    if (e.key === " " && (active || eligible(sel))) handledSpace = true;
    if (!active) {
      if (eligible(sel) && !e.ctrlKey && !e.metaKey && (e.key === "Enter" || e.key === " " || e.key === "F4" || (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")))) {
        e.preventDefault(); e.stopImmediatePropagation(); open(sel);
      }
      return;
    }
    if (e.key === "Tab") { close(); return; }
    if (e.key === "Escape") {
      e.preventDefault(); e.stopImmediatePropagation(); close(); return;
    }
    if (e.key === "Enter" || e.key === " " || (e.altKey && e.key === "ArrowUp")) {
      e.preventDefault(); e.stopImmediatePropagation(); choose(highlight); return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(e.key)) {
      e.preventDefault(); e.stopImmediatePropagation();
      const enabled = items.map((it, i) => it.disabled ? -1 : i).filter(i => i >= 0);
      if (!enabled.length) return;
      let pos = enabled.indexOf(highlight);
      if (e.key === "Home") pos = 0;
      else if (e.key === "End") pos = enabled.length - 1;
      else {
        const delta = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "PageDown" ? 10 : -10;
        pos = Math.max(0, Math.min(enabled.length - 1, pos + delta));
      }
      mark(enabled[pos]); return;
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault(); e.stopImmediatePropagation(); return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.stopImmediatePropagation();
      const now = Date.now();
      typed = (now - typedAt > 700 ? "" : typed) + e.key.toLowerCase(); typedAt = now;
      const start = highlight + (typed.length === 1 ? 1 : 0);
      for (let n = 0; n < items.length; n++) {
        const i = (Math.max(0, start) + n) % items.length;
        if (!items[i].disabled && items[i].el.textContent.toLowerCase().startsWith(typed)) { mark(i); break; }
      }
    }
  }, true);
  document.addEventListener("focusin", e => {
    if (active && e.target !== active && !(popup && popup.contains(e.target))) close();
  });
  window.addEventListener("blur", e => {
    if (e.target !== window) return;
    if (!outer) { close(); return; }
    // Clicking the outer-page menu can move browser focus out of the iframe.
    const menu = popup, o = outer;
    if (o.closingBlur) return;
    o.closingBlur = true;
    setTimeout(() => {
      o.closingBlur = false;
      if (popup !== menu || outer !== o) return;
      if (menu.matches(":hover") && o.d.hasFocus()) return;
      close();
    }, 0);
  });
  window.addEventListener("resize", () => close());
  document.addEventListener("scroll", e => {
    if (!active || !popup || popup.contains(e.target)) return;
    const r = active.getBoundingClientRect();
    if (!active.isConnected || (anchor && (Math.abs(r.left - anchor.left) > 1 || Math.abs(r.top - anchor.top) > 1))) close();
  }, true);
  window.addEventListener("keyup", e => {
    if (e.key === " " && handledSpace) {
      handledSpace = false;
      e.preventDefault(); e.stopImmediatePropagation();
    }
  }, true);
})();
