// ==UserScript==
// @name         江财教务·评教助手（优秀 + 无）
// @namespace    https://jwxt.jxufe.edu.cn/
// @version      1.0.4
// @description  学生评教自动填写：每道评分题优先选「优秀」，页面上所有开放式答题框（问卷题）统一填「无」。默认只填写、不提交。
// @match        *://jwxt.jxufe.edu.cn/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';
  if (window.__pjHelperLoaded) return;
  window.__pjHelperLoaded = true;

  /* ===================== 配置区（一般只需要改这里） ===================== */
  var CONFIG = {
    comment: '无',                                                     // 评语内容
    commentLong: '无。教师教学态度认真，讲解清晰，课堂组织有序，整体满意。',  // 评语有最少字数限制时自动改用这条
    autoFillOnLoad: true,   // 打开评教页就自动填写（不提交）
    maxRounds: 60           // 自动模式最多处理多少门课
  };
  /* ==================================================================== */

  var KEY = { auto: 'pj_auto_run', round: 'pj_round', idle: 'pj_idle' };
  var P = '[评教]';

  function log() {
    try {
      var a = [P].concat([].slice.call(arguments));
      console.log.apply(console, a);
    } catch (e) {}
  }

  /* ---------------------- 通用工具 ---------------------- */
  function safeRoot() { try { return window.top; } catch (e) { return window; } }

  // 收集当前能访问到的所有 document（含 iframe）
  function allDocs() {
    var docs = [];
    var seen = [];
    (function walk(win, depth) {
      if (!win || depth > 5) return;
      var d = null;
      try { d = win.document; } catch (e) { return; }
      if (!d || seen.indexOf(d) !== -1) return;
      seen.push(d);
      docs.push(d);
      var n = 0;
      try { n = win.frames.length; } catch (e) { n = 0; }
      for (var i = 0; i < n; i++) {
        try { walk(win.frames[i], depth + 1); } catch (e) {}
      }
    })(safeRoot(), 0);
    if (!docs.length) { try { docs.push(document); } catch (e) {} }
    return docs;
  }

  function norm(s) { return String(s == null ? '' : s).replace(/[\s\u3000\u00a0]+/g, ''); }
  function txt(el) { return norm(el && (el.innerText || el.textContent)); }
  function btnTxt(el) { return norm(txt(el) + ' ' + (el && el.value ? el.value : '')); }

  function isVisible(el) {
    try {
      if (!el || !el.getClientRects || !el.getClientRects().length) return false;
      var cs = el.ownerDocument.defaultView.getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
    } catch (e) { return false; }
  }

  /* ---------------------- 等级识别（核心） ---------------------- */
  function scoreOf(label, value) {
    var t = norm(label);
    var hit = 0;
    if (/不满意|很不满意|不及格|不合格|很差|差评|不好/.test(t)) hit = 1;
    else if (/优秀|满分|优(?!良|等|异)/.test(t)) hit = 5;
    else if (/非常满意|很满意|十分满意|满意|很好|好$/.test(t)) hit = 5;
    else if (/良好|优良|较满意|比较好|较好/.test(t)) hit = 4;
    else if (/中等|一般|基本满意|合格|还行/.test(t)) hit = 3;
    else if (/及格|较差|偏低/.test(t)) hit = 2;
    else if (/差$/.test(t)) hit = 1;

    if (!hit) {
      var raw = String(value == null ? '' : value).trim();
      if (/^-?\d+(\.\d+)?$/.test(raw)) {
        var v = parseFloat(raw);
        if (!isNaN(v)) hit = v > 0 ? 0.1 + v : 0.1;
      }
    }
    return hit;
  }

  function optionLabel(input) {
    var doc = input.ownerDocument;
    var parts = [];
    function push(s) { var v = norm(s); if (v) parts.push(v); }

    if (input.id) {
      var q = null;
      try {
        var id = (window.CSS && window.CSS.escape) ? window.CSS.escape(input.id) : input.id;
        q = doc.querySelector('label[for="' + id + '"]');
      } catch (e) {}
      if (q) push(q.textContent);
    }
    var wrap = null;
    try { wrap = input.closest ? input.closest('label') : null; } catch (e) {}
    if (wrap) push(wrap.textContent);

    var skip = /^(input|select|textarea|script|style)$/i;
    var n = input.nextSibling;
    var hops = 0;
    while (n && hops < 4) {
      if (n.nodeType === 3) {
        var t = String(n.textContent || '').trim();
        if (t) { push(t); break; }
      } else if (n.nodeType === 1) {
        if (!skip.test(n.tagName)) push(n.getAttribute('title') || n.textContent);
        break;
      }
      n = n.nextSibling;
      hops++;
    }

    var p = input.parentElement;
    if (p) {
      var pt = norm(p.textContent);
      if (pt && pt.length <= 10 && !/^[\d.]+$/.test(pt)) push(pt);
    }

    if (!parts.length) push(input.value);
    if (!parts.length) push(input.getAttribute('title'));
    return parts.join('|');
  }

  function pickBestOption(radios) {
    var best = null;
    for (var i = 0; i < radios.length; i++) {
      var r = radios[i];
      var label = optionLabel(r);
      var score = scoreOf(label, r.value);
      if (score > 0 && (!best || score > best.score)) best = { el: r, label: label, score: score };
    }
    return best;
  }

  function clickRadio(el) {
    try {
      if (el.checked) return 'already';
      if (typeof el.click === 'function') el.click();
      if (!el.checked) {
        try {
          var lab = el.closest ? el.closest('label') : null;
          if (!lab && el.id) lab = el.ownerDocument.querySelector('label[for="' + el.id + '"]');
          if (lab) lab.click();
        } catch (e) {}
      }
      if (!el.checked) {
        el.checked = true;
        ['input', 'change', 'click'].forEach(function (t) {
          try { el.dispatchEvent(new Event(t, { bubbles: true })); } catch (e) {}
        });
      }
      return el.checked ? 'filled' : 'failed';
    } catch (e) { return 'error:' + e.message; }
  }

  function fillRadioGroups(doc) {
    var out = { groups: 0, filled: 0, details: [] };
    var radios = [];
    try { radios = [].slice.call(doc.querySelectorAll('input[type="radio"]')); } catch (e) { return out; }
    if (!radios.length) return out;

    var byName = new Map();
    radios.forEach(function (r, i) {
      var name = r.name || ('__noname_' + i);
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(r);
    });

    byName.forEach(function (rs, name) {
      if (!rs.length) return;
      var best = pickBestOption(rs);
      if (!best) return;
      out.groups++;
      var st = clickRadio(best.el);
      if (st === 'filled') out.filled++;
      out.details.push({ name: name, pick: best.label, score: best.score, status: st });
    });
    return out;
  }

  function fillSelects(doc) {
    var out = { groups: 0, filled: 0, details: [] };
    var sels = [];
    try { sels = [].slice.call(doc.querySelectorAll('select')); } catch (e) { return out; }
    sels.forEach(function (sel) {
      if (sel.disabled) return;
      var opts = [].slice.call(sel.options || []);
      var best = null;
      opts.forEach(function (o) {
        if (!o.value && !norm(o.text)) return;
        var s = scoreOf(o.text, o.value);
        if (s > 0 && (!best || s > best.score)) best = { opt: o, label: norm(o.text), score: s };
      });
      if (!best || best.score < 3) return;
      out.groups++;
      if (sel.value === best.opt.value) {
        out.filled++;
        out.details.push({ name: 'select', pick: best.label, score: best.score, status: 'already' });
        return;
      }
      try {
        sel.value = best.opt.value;
        ['input', 'change'].forEach(function (t) {
          try { sel.dispatchEvent(new Event(t, { bubbles: true })); } catch (e) {}
        });
        out.filled++;
        out.details.push({ name: 'select', pick: best.label, score: best.score, status: 'filled' });
      } catch (e) {}
    });
    return out;
  }

  function countGradeGroups(doc) {
    var radios = [];
    try { radios = [].slice.call(doc.querySelectorAll('input[type="radio"]')); } catch (e) { return 0; }
    var byName = new Map();
    radios.forEach(function (r, i) {
      var name = r.name || ('__n' + i);
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(r);
    });
    var n = 0;
    byName.forEach(function (rs) { if (rs.length > 1 && pickBestOption(rs)) n++; });
    return n;
  }

  function fillStars(doc, hasRadio) {
    if (hasRadio) return 0;
    var nodes = [];
    try { nodes = [].slice.call(doc.querySelectorAll('[class*="star" i],[class*="Star" i]')); } catch (e) { return 0; }
    if (nodes.length < 3) return 0;

    var byParent = new Map();
    nodes.forEach(function (n) {
      if (!isVisible(n)) return;
      var p = n.parentElement;
      if (!p) return;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(n);
    });

    var clicked = 0;
    byParent.forEach(function (kids) {
      var uniq = kids.filter(function (k, i) { return kids.indexOf(k) === i; });
      if (uniq.length < 3) return;
      var target = uniq[uniq.length - 1];   // 最右边＝最高分
      try {
        target.click();
        if (target.parentElement) target.parentElement.click();
        clicked++;
      } catch (e) {}
    });
    if (clicked) log('检测到星级评分组件，已点击最高星 ×' + clicked);
    return clicked;
  }

  function fillGrades(doc) {
    var rr = fillRadioGroups(doc);
    var sr = fillSelects(doc);
    var star = fillStars(doc, rr.groups > 0 || sr.groups > 0);
    return {
      groups: rr.groups + sr.groups,
      filled: rr.filled + sr.filled + star,
      details: rr.details.concat(sr.details)
    };
  }

  /* ---------------------- 评语 ---------------------- */
  var COMMENT_HINT = /评语|意见|建议|备注|说说|反馈|comment|remark/i;

  function fieldHint(el) {
    var parts = [el.name, el.id, el.getAttribute('placeholder'), el.getAttribute('title')];
    try {
      var prev = el.previousElementSibling;
      if (prev) parts.push(prev.textContent);
      if (el.parentElement) parts.push(el.parentElement.textContent.slice(0, 80));
    } catch (e) {}
    return norm(parts.join(' '));
  }

  function minLenOf(el) {
    var a = parseInt(el.getAttribute('minlength'), 10);
    if (!isNaN(a) && a > 0) return a;
    var m = fieldHint(el).match(/(?:至少|不少于|最少|不低于)\s*(\d+)\s*字/);
    return m ? parseInt(m[1], 10) : 0;
  }

  function setValue(el, value) {
    try {
      var win = el.ownerDocument.defaultView;
      var desc = null;
      if (el.tagName === 'TEXTAREA') desc = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value');
      else if (el.tagName === 'INPUT') desc = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value');
      if (desc && desc.set) desc.set.call(el, value); else el.value = value;
    } catch (e) { try { el.value = value; } catch (e2) {} }
    ['input', 'change', 'keyup', 'blur'].forEach(function (t) {
      try { el.dispatchEvent(new Event(t, { bubbles: true })); } catch (e) {}
    });
  }

  function setRichText(el, value) {
    try {
      el.focus();
      el.textContent = value;
      try { el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value })); }
      catch (e) { el.dispatchEvent(new Event('input', { bubbles: true })); }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
      return true;
    } catch (e) { return false; }
  }

  // 这些输入框不是答题框，跳过
  var COMMENT_SKIP = /search|query|keyword|搜索|筛选|查询条件/i;

  function curText(el) {
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return String(el.value || '');
    return String(el.textContent || '');
  }

  // 把页面上"所有"开放式答题框都填成 CONFIG.comment（问卷式评价常有两三个）
  function fillComments(doc) {
    var targets = [];

    var tas = [];
    try { tas = [].slice.call(doc.querySelectorAll('textarea')); } catch (e) {}
    tas.forEach(function (el) {
      if (el.disabled || el.readOnly) return;
      if (!isVisible(el)) return;
      var hint = fieldHint(el);
      if (COMMENT_SKIP.test(hint)) return;
      targets.push({ el: el, kind: 'textarea', hint: hint });
    });

    var ces = [];
    try { ces = [].slice.call(doc.querySelectorAll('[contenteditable="true"]')); } catch (e) {}
    ces.forEach(function (el) {
      if (!isVisible(el)) return;
      var hint = fieldHint(el);
      if (COMMENT_SKIP.test(hint)) return;
      // 富文本编辑器内部还有嵌套的 contenteditable，只取最内层
      try {
        if (el.querySelectorAll('[contenteditable="true"]').length) return;
      } catch (e) {}
      targets.push({ el: el, kind: 'rich', hint: hint });
    });

    var done = [], skipped = [];
    targets.forEach(function (t, i) {
      if (norm(curText(t.el))) {
        skipped.push({ 第几处: i + 1, 原因: '已有内容，未覆盖' });
        return;
      }

      var text = CONFIG.comment;
      var need = 0;
      if (t.kind === 'textarea') need = minLenOf(t.el);
      else {
        var m = String(t.hint || '').match(/(?:至少|不少于|最少|不低于)\s*(\d+)\s*字/);
        need = m ? parseInt(m[1], 10) : 0;
      }
      if (need && need > text.length) {
        text = CONFIG.commentLong;
        while (text.length < need) text += '。';
      }

      var ok = false;
      if (t.kind === 'rich') ok = setRichText(t.el, text);
      else { setValue(t.el, text); ok = true; }
      if (ok) done.push({ 第几处: i + 1, 内容: text });
    });

    return { done: done, skipped: skipped, count: targets.length };
  }

  /* ---------------------- 提交 / 弹窗 / 下一门 ---------------------- */
  var SUBMIT_PRIORITY = [
    /提交评价|提交评教|提交问卷|完成评价|保存并提交|提交调查/,
    /^提交$/,
    /^确认提交$/,
    /^确定$/,
    /^保存$/
  ];
  var SUBMIT_SKIP = /重填|重置|取消|返回|打印|预览|导出|查看|下载|上一步|退出/;

  function findSubmit() {
    var docs = allDocs();
    for (var d = 0; d < docs.length; d++) {
      var list = [];
      try {
        list = [].slice.call(docs[d].querySelectorAll('button,input[type="submit"],input[type="button"],a,[role="button"]'));
      } catch (e) { continue; }
      var vis = list.filter(function (el) { return isVisible(el) && !el.disabled; });
      for (var p = 0; p < SUBMIT_PRIORITY.length; p++) {
        for (var i = 0; i < vis.length; i++) {
          var t = btnTxt(vis[i]);
          if (SUBMIT_SKIP.test(t)) continue;
          if (SUBMIT_PRIORITY[p].test(t)) return vis[i];
        }
      }
    }
    return null;
  }

  function patchConfirm(win) {
    try {
      if (win.__pjPatched) return;
      win.__pjPatched = true;
      var rawConfirm = win.confirm;
      var rawAlert = win.alert;
      win.confirm = function (msg) {
        log('confirm →', msg);
        if (win.__pjAutoOn) return true;
        return rawConfirm ? rawConfirm.call(win, msg) : true;
      };
      win.alert = function (msg) {
        log('alert →', msg);
        if (win.__pjAutoOn) return;
        return rawAlert ? rawAlert.call(win, msg) : undefined;
      };
    } catch (e) {}
  }

  function clickDialogOk() {
    var DIALOG = '[class*="dialog" i],[class*="layer" i],[class*="modal" i],[class*="popup" i],[class*="confirm" i],[class*="alert" i]';
    var hit = 0;
    allDocs().forEach(function (doc) {
      var els = [];
      try { els = [].slice.call(doc.querySelectorAll('button,a,div,span,input[type="button"]')); } catch (e) { return; }
      els.forEach(function (el) {
        if (!isVisible(el)) return;
        var t = btnTxt(el);
        if (!/^(确定|确认|是|继续|OK|好)$/.test(t)) return;
        var box = null;
        try { box = el.closest(DIALOG); } catch (e) {}
        if (!box) return;
        try {
          var kids = [].slice.call(el.querySelectorAll('*'));
          if (kids.some(function (k) { return /^(确定|确认|是|OK)$/.test(btnTxt(k)); })) return;
        } catch (e) {}
        try { el.click(); hit++; } catch (e) {}
      });
    });
    if (hit) log('已点击弹窗确定 ×' + hit);
    return hit;
  }

  var NEXT_TEXT = /^(评价|评教|进行评估|去评价|进行评价|评分|开始评价|我要评价|评价课程)$/;
  var DONE_TEXT = /已评|已提交|已完成|已评价|已填写/;

  function clickNextCourse() {
    var docs = allDocs();
    for (var d = 0; d < docs.length; d++) {
      var els = [];
      try {
        els = [].slice.call(docs[d].querySelectorAll('a,button,[role="button"],input[type="button"]'));
      } catch (e) { continue; }
      var vis = els.filter(function (el) { return isVisible(el) && !el.disabled; });
      for (var i = 0; i < vis.length; i++) {
        var el = vis[i];
        var t = btnTxt(el);
        if (!NEXT_TEXT.test(t)) continue;
        var row = null;
        try { row = el.closest('tr') || el.parentElement; } catch (e) {}
        if (row && DONE_TEXT.test(txt(row)) && !/查看/.test(t)) continue;
        try {
          el.click();
          log('已点击「' + t + '」进入下一门课');
          return true;
        } catch (e) {}
      }
    }
    return false;
  }

  /* ---------------------- 主流程 ---------------------- */
  function scan() {
    var res = { groups: 0, filled: 0, comment: 0, details: [], docs: 0 };
    var docs = allDocs();
    res.docs = docs.length;
    docs.forEach(function (doc) {
      var g = fillGrades(doc);
      res.groups += g.groups;
      res.filled += g.filled;
      res.details = res.details.concat(g.details);
    });
    return res;
  }

  function doFill() {
    var res = scan();
    var comments = [], skipped = [];
    allDocs().forEach(function (doc) {
      var r = fillComments(doc);
      comments = comments.concat(r.done);
      skipped = skipped.concat(r.skipped);
    });
    return { groups: res.groups, filled: res.filled, details: res.details, comments: comments, skipped: skipped };
  }

  /* ---------------------- 自动模式（填+交+下一门） ---------------------- */
  function autoOn() {
    try { return window.sessionStorage.getItem(KEY.auto) === '1'; }
    catch (e) { return window.__pjAutoOn === true; }
  }
  function setAuto(v) {
    try { v ? window.sessionStorage.setItem(KEY.auto, '1') : window.sessionStorage.removeItem(KEY.auto); } catch (e) {}
    window.__pjAutoOn = v;
    try { allDocs().forEach(function (d) { patchConfirm(d.defaultView); }); } catch (e) {}
  }
  function bumpIdle(n) {
    try {
      var cur = parseInt(window.sessionStorage.getItem(KEY.idle) || '0', 10) || 0;
      window.sessionStorage.setItem(KEY.idle, String(n === 'reset' ? 0 : cur + 1));
      return n === 'reset' ? 0 : cur + 1;
    } catch (e) { return 1; }
  }

  function autoStep() {
    if (!autoOn()) return;
    var round = 0;
    try {
      round = parseInt(window.sessionStorage.getItem(KEY.round) || '0', 10) + 1;
      window.sessionStorage.setItem(KEY.round, String(round));
    } catch (e) {}
    if (round > CONFIG.maxRounds) return stopAuto('达到最大轮数 ' + CONFIG.maxRounds);

    var act = false;

    // 1) 有表单 → 填
    var g = scan();
    if (g.groups > 0) {
      act = true;
      bumpIdle('reset');
      var cf = 0;
      allDocs().forEach(function (d) { cf += fillComments(d).done.length; });
      setStatus('第 ' + round + ' 轮：已选 ' + g.filled + '/' + g.groups + ' 项，评语 ' + cf + ' 处');
    }

    // 2) 提交
    if (g.groups > 0) {
      var sub = findSubmit();
      if (sub) {
        try { sub.click(); act = true; log('已点击提交：' + btnTxt(sub)); } catch (e) {}
        setTimeout(clickDialogOk, 700);
        setTimeout(clickDialogOk, 1600);
      }
    }

    // 3) 下一门
    setTimeout(function () {
      var moved = clickNextCourse();
      if (moved) { bumpIdle('reset'); return; }
      if (g.groups > 0) { bumpIdle('reset'); return; }   // 提交后页面会跳走，不算卡住
      var idle = bumpIdle();
      if (idle >= 3) { stopAuto('连续 3 次没找到可操作的评教表单/课程'); return; }
      setTimeout(autoStep, 1800);
    }, 2600);
  }

  function stopAuto(reason) {
    setAuto(false);
    try { window.sessionStorage.removeItem(KEY.round); window.sessionStorage.removeItem(KEY.idle); } catch (e) {}
    setStatus('自动模式已停止' + (reason ? '：' + reason : ''));
    log('自动模式已停止', reason || '');
  }

  /* ---------------------- 面板 ---------------------- */
  var PANEL = { win: null };

  function setStatus(t) {
    try {
      var doc = PANEL.win && PANEL.win.document;
      var el = doc && doc.getElementById('pj-status');
      if (el) el.textContent = t;
      log(t);
    } catch (e) { log(t); }
  }

  function ownerTarget() {
    var docs = allDocs();
    var best = null, bestScore = -1;
    docs.forEach(function (doc) {
      var s = 0;
      try {
        s += countGradeGroups(doc) * 3;
        if (doc.querySelector('textarea')) s += 2;
      } catch (e) {}
      var win = null;
      try { win = doc.defaultView; } catch (e) {}
      if (win && s > bestScore) { best = win; bestScore = s; }
    });
    return bestScore >= 3 ? best : null;
  }

  function buildPanel() {
    var win = ownerTarget();
    if (!win) return false;
    var doc = win.document;
    if (doc.getElementById('pj-helper')) { PANEL.win = win; return true; }
    PANEL.win = win;

    var box = doc.createElement('div');
    box.id = 'pj-helper';
    box.style.cssText = [
      'position:fixed', 'right:14px', 'bottom:14px', 'z-index:2147483647',
      'width:240px', 'padding:10px 12px', 'border-radius:10px',
      'background:rgba(24,26,32,.95)', 'color:#e9eaee',
      'font:12px/1.6 -apple-system,"Microsoft YaHei",sans-serif',
      'box-shadow:0 8px 26px rgba(0,0,0,.4)', 'border:1px solid rgba(255,255,255,.14)'
    ].join(';');

    var b1 = 'flex:1 0 46%;padding:5px 0;border:0;border-radius:6px;background:#2f6bff;color:#fff;font-size:12px;cursor:pointer';
    var b2 = 'flex:1 0 46%;padding:5px 0;border:0;border-radius:6px;background:#42474f;color:#fff;font-size:12px;cursor:pointer';

    box.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">' +
        '<b>评教助手 · 优秀 + 无</b>' +
        '<span id="pj-close" style="cursor:pointer;opacity:.55;padding:0 3px">✕</span>' +
      '</div>' +
      '<div id="pj-status" style="opacity:.85;margin-bottom:8px">待扫描</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:6px">' +
        '<button id="pj-scan" style="' + b2 + '">扫描</button>' +
        '<button id="pj-fill" style="' + b1 + '">一键填写</button>' +
        '<button id="pj-submit" style="' + b1 + '">提交</button>' +
        '<button id="pj-next" style="' + b2 + '">下一门</button>' +
        '<button id="pj-auto" style="flex:1 0 100%;padding:5px 0;border:0;border-radius:6px;background:#c1440e;color:#fff;font-size:12px;cursor:pointer">自动跑完剩余课程</button>' +
        '<button id="pj-stop" style="flex:1 0 100%;padding:4px 0;border:0;border-radius:6px;background:#2a2d33;color:#cfd2d6;font-size:11px;cursor:pointer">停止自动</button>' +
      '</div>' +
      '<div style="margin-top:7px;opacity:.5;font-size:11px">先扫描核对，再一键填写；提交请你自己点</div>';

    doc.body.appendChild(box);

    function on(id, fn) {
      var el = doc.getElementById(id);
      if (!el) return;
      el.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); try { fn(); } catch (e) { log('出错', e); } });
    }

    on('pj-close', function () { box.style.display = 'none'; });

    on('pj-scan', function () {
      var r = scan();
      var lines = r.details.map(function (d) { return d.name + ' → ' + d.pick + ' (' + d.status + ')'; });
      log('扫描结果：识别到 ' + r.groups + ' 个评分项（已填 ' + r.filled + '），文档数 ' + r.docs);
      if (lines.length) console.table(r.details);
      setStatus(r.groups ? ('识别 ' + r.groups + ' 项，已填 ' + r.filled + ' 项') : '没识别到评分项，看下方提示');
      if (!r.groups) {
        log('未发现可识别的单选框/下拉框。可能是自定义评分组件：请把该题截图或 HTML 片段发我，我按结构改脚本。');
      }
    });

    on('pj-fill', function () {
      var r = doFill();
      setStatus('评分 ' + r.filled + '/' + r.groups + ' 项 · 评语 ' + r.comments.length + ' 处「' + CONFIG.comment + '」');
      if (r.groups && r.filled < r.groups) log('有 ' + (r.groups - r.filled) + ' 项没点上，请人工确认');
      if (r.comments.length) console.table(r.comments);
      if (r.skipped.length) log('跳过了已有内容的输入框：', r.skipped);
    });

    on('pj-submit', function () {
      var sub = findSubmit();
      if (!sub) { setStatus('没找到提交按钮，手动点吧'); return; }
      try { sub.click(); setStatus('已点击：' + btnTxt(sub)); } catch (e) {}
      setTimeout(clickDialogOk, 600);
      setTimeout(clickDialogOk, 1400);
      setTimeout(function () { clickNextCourse(); }, 2200);
    });

    on('pj-next', function () {
      setStatus(clickNextCourse() ? '已进入下一门' : '没找到「评价」入口');
    });

    on('pj-auto', function () {
      try { window.sessionStorage.setItem(KEY.round, '0'); window.sessionStorage.setItem(KEY.idle, '0'); } catch (e) {}
      setAuto(true);
      setStatus('自动模式启动');
      setTimeout(autoStep, 300);
    });

    on('pj-stop', function () { stopAuto('手动停止'); });

    return true;
  }

  /* ---------------------- 启动 ---------------------- */
  function boot() {
    try { allDocs().forEach(function (d) { patchConfirm(d.defaultView); }); } catch (e) {}
    var shown = false;
    try { shown = buildPanel(); } catch (e) { log('建面板失败', e); }

    if (CONFIG.autoFillOnLoad) {
      var tries = 0;
      (function tryFill() {
        var r = doFill();
        if (r.groups > 0 || r.comments.length > 0) {
          log('自动填写完成：评分 ' + r.filled + '/' + r.groups + ' 项，评语 ' + r.comments.length + ' 处「' + CONFIG.comment + '」');
          if (r.skipped.length) log('以下输入框已有内容，未覆盖：', r.skipped);
          if (PANEL.win) setStatus('评分 ' + r.filled + '/' + r.groups + ' 项 · 评语 ' + r.comments.length + ' 处，请核对后提交');
          return;
        }
        tries++;
        if (tries < 6) setTimeout(tryFill, 800);
      })();
    }

    // 自动模式跨页续跑
    if (autoOn()) setTimeout(autoStep, 900);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, false);
  } else {
    boot();
  }
})();
