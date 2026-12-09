/* ####################################################################
 * 【重要】这不是油猴脚本！不要导入 Tampermonkey，导进去会显示"没有名称"且不生效。
 * 正确用法：打开评教页面 → F12 → Console → 粘贴本文件全部内容 → 回车。
 * 想在油猴里用，请安装另一个文件：江财评教助手.user.js
 * ####################################################################
 */
/* ============================================================
 * 江财教务 · 评教一键填写（浏览器控制台版）
 * 用法：打开评教页面 → F12 → Console → 粘贴本文件全部内容 → 回车
 * 功能：每道评分题自动选「优秀」；页面上所有开放式答题框（问卷题，
 *      包括"是否愿意推荐""相关意见"这类）统一填「无」。
 *      不会自动提交，你核对无误后自己点提交按钮。
 * 说明：只在本页面生效，切换课程/刷新后需要再粘一次。
 * ============================================================ */
(function () {
  'use strict';

  var COMMENT = '无';
  var COMMENT_LONG = '无。教师教学态度认真，讲解清晰，课堂组织有序，整体满意。';
  var P = '[评教]';

  /* ---------- 拿到页面里所有 iframe 的 document ---------- */
  function allDocs() {
    var docs = [], seen = [];
    (function walk(win, depth) {
      if (!win || depth > 5) return;
      var d = null;
      try { d = win.document; } catch (e) { return; }
      if (!d || seen.indexOf(d) !== -1) return;
      seen.push(d); docs.push(d);
      var n = 0;
      try { n = win.frames.length; } catch (e) { n = 0; }
      for (var i = 0; i < n; i++) { try { walk(win.frames[i], depth + 1); } catch (e) {} }
    })(window, 0);
    return docs;
  }

  var norm = function (s) { return String(s == null ? '' : s).replace(/[\s\u3000\u00a0]+/g, ''); };

  /* ---------- 判断一个选项是不是「优秀」 ---------- */
  function scoreOf(label, value) {
    var t = norm(label), hit = 0;
    if (/不满意|很不满意|不及格|不合格|很差|差评|不好/.test(t)) hit = 1;
    else if (/优秀|满分|优(?!良|等|异)/.test(t)) hit = 5;
    else if (/非常满意|很满意|十分满意|满意|很好/.test(t)) hit = 5;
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

  /* ---------- 取选项文字 ---------- */
  function labelOf(input) {
    var parts = [], push = function (s) { var v = norm(s); if (v) parts.push(v); };
    try {
      if (input.id) {
        var q = input.ownerDocument.querySelector('label[for="' + input.id + '"]');
        if (q) push(q.textContent);
      }
      var wrap = input.closest ? input.closest('label') : null;
      if (wrap) push(wrap.textContent);

      var skip = /^(input|select|textarea|script|style)$/i, n = input.nextSibling, hops = 0;
      while (n && hops < 4) {
        if (n.nodeType === 3) {
          var t = String(n.textContent || '').trim();
          if (t) { push(t); break; }
        } else if (n.nodeType === 1) {
          if (!skip.test(n.tagName)) push(n.getAttribute('title') || n.textContent);
          break;
        }
        n = n.nextSibling; hops++;
      }
      var p = input.parentElement;
      if (p) {
        var pt = norm(p.textContent);
        if (pt && pt.length <= 10 && !/^[\d.]+$/.test(pt)) push(pt);
      }
    } catch (e) {}
    if (!parts.length) push(input.value);
    return parts.join('|');
  }

  function choose(radios) {
    var best = null;
    for (var i = 0; i < radios.length; i++) {
      var s = scoreOf(labelOf(radios[i]), radios[i].value);
      if (s > 0 && (!best || s > best.score)) best = { el: radios[i], label: labelOf(radios[i]), score: s };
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
    } catch (e) { return 'error'; }
  }

  /* ---------- 填答题框：全部填「无」 ---------- */
  function setValue(el, val) {
    try {
      var win = el.ownerDocument.defaultView, desc = null;
      if (el.tagName === 'TEXTAREA') desc = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value');
      else if (el.tagName === 'INPUT') desc = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value');
      if (desc && desc.set) desc.set.call(el, val); else el.value = val;
    } catch (e) { try { el.value = val; } catch (e2) {} }
    ['input', 'change', 'keyup', 'blur'].forEach(function (t) {
      try { el.dispatchEvent(new Event(t, { bubbles: true })); } catch (e) {}
    });
  }

  var SKIP_HINT = /search|query|keyword|搜索|筛选|查询条件/i;

  function ctxOf(el) {
    var parts = [el.name, el.id, el.getAttribute('placeholder'), el.getAttribute('title'),
      el.parentElement ? el.parentElement.textContent.slice(0, 80) : ''];
    return norm(parts.join(' '));
  }

  function fillAllComments(doc) {
    var filled = 0, skipped = 0;

    [].slice.call(doc.querySelectorAll('textarea')).forEach(function (el) {
      if (el.disabled || el.readOnly) return;
      if (!el.getClientRects().length) return;
      var ctx = ctxOf(el);
      if (SKIP_HINT.test(ctx)) return;
      if (norm(el.value)) { skipped++; return; }

      var text = COMMENT;
      var min = parseInt(el.getAttribute('minlength'), 10) || 0;
      var m = ctx.match(/(?:至少|不少于|最少|不低于)\s*(\d+)\s*字/);
      if (m) min = Math.max(min, parseInt(m[1], 10));
      if (min > text.length) text = COMMENT_LONG;
      while (text.length < min) text += '。';

      setValue(el, text);
      filled++;
      console.log(P, '答题框 ' + (filled + skipped) + ' →「' + text + '」');
    });

    // 富文本编辑器（contenteditable），取最内层
    [].slice.call(doc.querySelectorAll('[contenteditable="true"]')).forEach(function (el) {
      if (!el.getClientRects().length) return;
      if (el.querySelectorAll('[contenteditable="true"]').length) return;
      if (SKIP_HINT.test(ctxOf(el))) return;
      if (norm(el.textContent)) { skipped++; return; }
      try {
        el.focus();
        el.textContent = COMMENT;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
        filled++;
      } catch (e) {}
    });

    return { filled: filled, skipped: skipped };
  }

  /* ---------- 主流程 ---------- */
  var docs = allDocs();
  var stat = { groups: 0, filled: 0, missing: [], boxes: 0, skipped: 0 };

  docs.forEach(function (doc, di) {
    var radios = [].slice.call(doc.querySelectorAll('input[type="radio"]'));
    var byName = new Map();
    radios.forEach(function (r, i) {
      var name = r.name || ('__' + i);
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(r);
    });
    byName.forEach(function (rs, name) {
      if (!rs.length) return;
      var best = choose(rs);
      if (!best) return;
      stat.groups++;
      var st = clickRadio(best.el);
      if (st !== 'filled') stat.missing.push(name + '(' + st + ')');
      else stat.filled++;
      console.log(P, '文档' + di, name, '→', best.label, '(' + st + ')');
    });

    var c = fillAllComments(doc);
    stat.boxes += c.filled;
    stat.skipped += c.skipped;
  });

  /* ---------- 结果汇报 ---------- */
  console.log('%c' + P + ' 填写完成', 'color:#2f6bff;font-weight:bold');
  console.log('评分项：识别 ' + stat.groups + ' 组，已选 ' + stat.filled + ' 组');
  console.log('答题框：已填 ' + stat.boxes + ' 个（内容「' + COMMENT + '」）' +
    (stat.skipped ? '，跳过已有内容 ' + stat.skipped + ' 个' : ''));
  if (stat.missing.length) console.warn('这些题没点上，请人工确认：', stat.missing.join(', '));
  if (!stat.groups && !stat.boxes) {
    console.warn(P + ' 没识别到评分项和答题框：可能本页是课程列表（点「评价」进去后再运行一次），' +
      '或者是自定义评分组件。把页面截图或该题 HTML 发我，我按结构改。');
  }
  console.log('核对无误后，自己点页面上的「提交」按钮。');
})();
