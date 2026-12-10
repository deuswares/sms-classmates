/* پیامک به هم‌کلاسی‌ها — نسخه ۲
   ثبت‌نام و فهرست اعضا از Cloudflare Worker (+ KV) می‌آیند؛ ارسال خبر همگانی
   (Broadcast) برای همه اعضاست. شماره‌ها و کلید API هرگز در این فایل نیستند.
   مسیر GitHub Actions فقط برای صاحب سایت (فهرست classmates.json) باقی مانده. */
(function () {
  "use strict";

  var HISTORY_KEY = "sms_history_v1";
  var SETTINGS_KEY = "sms_settings_v1";
  var FA = "fa-IR";
  var MAX_MESSAGE = 1000;

  var members = []; // [{name, mobile, joinedAt}]
  var classmates = []; // [{id, name}] — فقط برای مسیر GitHub Actions

  var $ = function (id) { return document.getElementById(id); };

  function fa(n) { return Number(n).toLocaleString(FA); }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ---------- Iranian mobile normalization (same rule as worker.js) ---------- */

  function normalizeMobile(raw) {
    if (typeof raw !== "string") return null;
    var s = raw
      .replace(/[۰-۹]/g, function (d) { return "۰۱۲۳۴۵۶۷۸۹".indexOf(d); })
      .replace(/[٠-٩]/g, function (d) { return "٠١٢٣٤٥٦٧٨٩".indexOf(d); })
      .replace(/[\s\-()]/g, "");
    if (s.indexOf("+98") === 0) s = "0" + s.slice(3);
    else if (s.indexOf("0098") === 0) s = "0" + s.slice(4);
    else if (s.indexOf("98") === 0) s = "0" + s.slice(2);
    return /^09\d{9}$/.test(s) ? s : null;
  }

  /* ---------- settings ---------- */

  /* Worker URL پیش‌فرض: تنظیم ذخیره‌شده در مرورگر اول است؛ اگر نباشد،
     از config.js (ساخته‌شده با setup.bat) می‌آید؛ اگر آن هم نباشد خالی است.
     config.js فقط آدرس عمومی Worker را دارد — هیچ Secret یا رمزی در آن نیست. */
  function resolveWorkerUrl(savedUrl) {
    var saved = typeof savedUrl === "string" ? savedUrl.trim() : "";
    if (saved) return saved;
    var cfg = (typeof window !== "undefined" && window.SITE_CONFIG) || null;
    var fromConfig = cfg && typeof cfg.workerUrl === "string" ? cfg.workerUrl.trim() : "";
    return fromConfig || "";
  }

  function loadSettings() {
    var s = { backend: "worker", owner: "", repo: "", workerUrl: "", workerPassword: "" };
    try {
      var raw = JSON.parse(localStorage.getItem(SETTINGS_KEY));
      if (raw) Object.assign(s, raw);
    } catch (e) {}
    s.workerUrl = resolveWorkerUrl(s.workerUrl);
    return s;
  }

  function saveSettings() {
    var s = {
      backend: (document.querySelector('input[name="backend"]:checked') || {}).value || "worker",
      owner: $("gh-owner").value.trim(),
      repo: $("gh-repo").value.trim(),
      workerUrl: $("worker-url").value.trim(),
      workerPassword: $("worker-password").value
    };
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) {}
    return s;
  }

  function applySettings(s) {
    var radio = document.querySelector('input[name="backend"][value="' + s.backend + '"]');
    if (radio) radio.checked = true;
    $("gh-owner").value = s.owner || "";
    $("gh-repo").value = s.repo || "";
    $("worker-url").value = s.workerUrl || "";
    $("worker-password").value = s.workerPassword || "";
    onBackendChange();
  }

  function currentBackend() {
    var checked = document.querySelector('input[name="backend"]:checked');
    return checked ? checked.value : "worker";
  }

  function onBackendChange() {
    var backend = currentBackend();
    $("github-settings").hidden = backend !== "github";
    $("worker-settings").hidden = backend !== "worker";
    saveSettings();
    updateStats();
    if (backend === "worker") loadMembers();
  }

  function workerBase(settings) {
    return (settings.workerUrl || "").replace(/\/+$/, "");
  }

  /* ---------- worker error messages ---------- */

  function workerErrorText(data, fallback) {
    var code = (data && data.error) || "";
    switch (code) {
      case "invalid_name": return "نام را وارد کنید (حداکثر ۶۰ حرف).";
      case "invalid_mobile": return "شماره موبایل ایران باید با 09 شروع شود و ۱۱ رقم باشد.";
      case "already_registered": return "این شماره موبایل قبلاً ثبت شده است.";
      case "invalid_message": return "متن خبر را بنویسید (حداکثر ۱۰۰۰ حرف).";
      case "invalid_schedule": return "ارسال زمان‌دار باید بین ۱ ساعت تا ۳۶۵ روز آینده باشد.";
      case "wrong_password": return "رمز ارسال اشتباه است یا وارد نشده.";
      case "rate_limited": return "تعداد درخواست از این دستگاه زیاد است؛ یک ساعت دیگر دوباره تلاش کن.";
      case "cooldown": {
        var mins = data.retryAfterSeconds ? Math.ceil(data.retryAfterSeconds / 60) : 10;
        return "ارسال قبلی کمتر از ۱۰ دقیقه پیش بوده؛ حدود " + fa(mins) + " دقیقه دیگر دوباره تلاش کن.";
      }
      case "no_members": return "هنوز کسی ثبت‌نام نکرده است؛ اول ثبت‌نام کن.";
      case "smsir_error": return "خطا از سمت sms.ir: " + (data.detail || "نامشخص");
      case "kv_not_configured": return "Worker به‌درستی پیکربندی نشده (KV متصل نیست).";
      case "not_found": return "آدرس Worker درست نیست (مسیر پیدا نشد).";
      default: return (data && data.error) ? data.error : (fallback || "خطای نامشخص");
    }
  }

  /* ---------- registration ---------- */

  function showRegisterError(msg) {
    var el = $("register-error");
    el.textContent = msg;
    el.hidden = !msg;
  }

  function showRegisterResult(html, ok) {
    var el = $("register-result");
    el.innerHTML = html;
    el.className = "result " + (ok ? "success" : "failure");
    el.hidden = false;
  }

  function setRegisterBusy(busy) {
    var btn = $("register-button");
    btn.disabled = busy;
    btn.textContent = busy ? "در حال ثبت‌نام…" : "ثبت‌نام";
  }

  function onRegister() {
    showRegisterError("");
    $("register-result").hidden = true;
    var settings = saveSettings();
    var base = workerBase(settings);
    if (!base) {
      showRegisterError("اول آدرس Worker را در بخش تنظیمات وارد کن.");
      return;
    }
    var name = $("reg-name").value.trim();
    if (!name) { showRegisterError("نام را وارد کنید."); return; }
    if (name.length > 60) { showRegisterError("نام حداکثر ۶۰ حرف می‌تواند باشد."); return; }
    var mobile = normalizeMobile($("reg-mobile").value);
    if (!mobile) {
      showRegisterError("شماره موبایل ایران باید با 09 شروع شود و ۱۱ رقم باشد.");
      return;
    }
    var hideNumber = $("reg-hide-number").checked;
    setRegisterBusy(true);
    logEvent("info", "ثبت‌نام", name + (hideNumber ? " — (شماره پنهان)" : " — " + mobile));
    fetch(base + "/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name, mobile: mobile, hideNumber: hideNumber })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
      .then(function (res) {
        setRegisterBusy(false);
        if (!res.data.ok) {
          showRegisterError(workerErrorText(res.data, "ثبت‌نام انجام نشد (HTTP " + res.status + ")"));
          logEvent("error", "ثبت‌نام انجام نشد", workerErrorText(res.data, "HTTP " + res.status));
          return;
        }
        showRegisterResult(
          '<div class="result-title">خوش آمدی، ' + escapeHtml(res.data.name) + '!</div>' +
          "<p>ثبت‌نامت انجام شد؛ خبرها را با پیامک می‌گیری.</p>",
          true
        );
        $("reg-name").value = "";
        $("reg-mobile").value = "";
        $("reg-hide-number").checked = false;
        logEvent("success", "ثبت‌نام انجام شد", res.data.name);
        loadMembers();
      })
      .catch(function (err) {
        setRegisterBusy(false);
        showRegisterError("ارتباط با Worker برقرار نشد: " + err.message);
        logEvent("error", "ثبت‌نام انجام نشد", "ارتباط با Worker برقرار نشد: " + err.message);
      });
  }

  /* ---------- members ---------- */

  function renderMembers() {
    var list = $("member-list");
    $("member-count").textContent = fa(members.length) + " نفر";
    $("members-empty").hidden = members.length > 0;
    list.innerHTML = "";
    members.forEach(function (m) {
      var item = document.createElement("div");
      item.className = "member-item";
      var avatar = document.createElement("span");
      avatar.className = "member-avatar";
      avatar.textContent = m.name ? m.name.trim().charAt(0) : "؟";
      var info = document.createElement("div");
      info.className = "member-info";
      var nameSpan = document.createElement("span");
      nameSpan.className = "member-name";
      nameSpan.textContent = m.name;
      var mobileSpan = document.createElement("span");
      mobileSpan.className = "member-mobile";
      mobileSpan.textContent = m.hidden ? "***" : (m.mobile || "");
      mobileSpan.dir = "ltr";
      info.appendChild(nameSpan);
      info.appendChild(mobileSpan);
      item.appendChild(avatar);
      item.appendChild(info);
      list.appendChild(item);
    });
    updateStats();
  }

  function loadMembers() {
    var settings = loadSettings();
    var base = workerBase(settings);
    var hint = $("members-hint");
    if (currentBackend() !== "worker") {
      hint.hidden = true;
      return;
    }
    if (!base) {
      hint.hidden = false;
      members = [];
      renderMembers();
      logEvent("warn", "فهرست اعضا بارگذاری نشد", "آدرس Worker تنظیم نشده");
      return;
    }
    hint.hidden = true;
    fetch(base + "/members")
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.ok && Array.isArray(data.members)) {
          members = data.members;
        } else {
          members = [];
        }
        renderMembers();
        logEvent("success", "فهرست اعضا بارگذاری شد", fa(members.length) + " عضو");
      })
      .catch(function (err) {
        members = [];
        renderMembers();
        $("members-hint").hidden = false;
        $("members-hint").textContent = "فهرست اعضا بارگذاری نشد؛ آدرس Worker را در تنظیمات چک کن.";
        logEvent("error", "فهرست اعضا بارگذاری نشد", "ارتباط با Worker برقرار نشد: " + err.message);
      });
  }

  function loadClassmates() {
    return fetch("classmates.json")
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) {
        classmates = data;
        updateStats();
      })
      .catch(function () {
        classmates = [];
        updateStats();
      });
  }

  /* ---------- recipients (depends on backend) ---------- */

  function recipientCount() {
    var backend = currentBackend();
    if (backend === "github") return classmates.length;
    if (members.length) return members.length;
    return classmates.length;
  }

  function recipientNames() {
    var backend = currentBackend();
    if (backend === "github") return classmates.map(function (c) { return c.name; });
    if (members.length) return members.map(function (m) { return m.name; });
    return classmates.map(function (c) { return c.name; });
  }

  /* ---------- message stats ---------- */

  function isPersian(text) {
    return /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
  }

  function smsParts(text) {
    var len = text.length;
    if (len === 0) return 0;
    var first, next;
    if (isPersian(text)) { first = 70; next = 67; }
    else { first = 160; next = 153; }
    if (len <= first) return 1;
    return 1 + Math.ceil((len - first) / next);
  }

  function updateStats() {
    var text = $("message").value;
    var parts = smsParts(text);
    var count = recipientCount();
    $("stat-chars").innerHTML = "<b>" + fa(text.length) + "</b> کاراکتر";
    $("stat-parts").innerHTML = "<b>" + fa(parts) + "</b> بخش پیامک";
    $("stat-recipients").innerHTML = "<b>" + fa(count) + "</b> گیرنده";
    $("stat-cost").innerHTML = "تخمین اعتبار: <b>" + fa(parts * count) + "</b>";
  }

  /* ---------- templates ---------- */

  var TEMPLATES = {
    class: "سلام! یادآوری می‌کنم کلاس فردا ساعت ۸ صبح برگزار می‌شود. لطفاً حضور داشته باشید.",
    exam: "سلام! امتحان درس ریاضی روز شنبه ساعت ۱۰ صبح برگزار می‌شود. موفق باشید!",
    custom: ""
  };

  function initTemplates() {
    document.querySelectorAll("#template-chips .chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        $("message").value = TEMPLATES[chip.getAttribute("data-template")] || "";
        $("message").focus();
        updateStats();
      });
    });
  }

  /* ---------- schedule ---------- */

  function parseSchedule() {
    var v = $("send-datetime").value;
    if (!v) return { value: null, error: null };
    var ts = Math.floor(new Date(v).getTime() / 1000);
    if (isNaN(ts)) return { value: null, error: "زمان انتخاب‌شده معتبر نیست." };
    var now = Math.floor(Date.now() / 1000);
    if (ts < now + 3600) return { value: null, error: "ارسال زمان‌دار باید دست‌کم ۱ ساعت آینده باشد." };
    if (ts > now + 365 * 86400) return { value: null, error: "ارسال زمان‌دار حداکثر تا ۳۶۵ روز آینده مجاز است." };
    return { value: ts, error: null };
  }

  /* ---------- history ---------- */

  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []; }
    catch (e) { return []; }
  }

  function saveHistory(items) {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(items)); } catch (e) {}
  }

  function addHistory(entry) {
    var items = loadHistory();
    items.unshift(entry);
    items = items.slice(0, 50);
    saveHistory(items);
    renderHistory();
  }

  function renderHistory() {
    var items = loadHistory();
    var list = $("history-list");
    $("history-empty").hidden = items.length > 0;
    list.innerHTML = "";
    items.forEach(function (h) {
      var li = document.createElement("li");
      var meta = document.createElement("div");
      meta.className = "history-meta";
      meta.textContent =
        new Date(h.time).toLocaleString(FA) + " — " +
        fa(h.count) + " گیرنده — " + h.status +
        (h.ref ? " — " + h.ref : "") +
        (h.cost != null ? " — اعتبار: " + fa(h.cost) : "");
      var text = document.createElement("div");
      text.className = "history-text";
      text.textContent = h.snippet;
      li.appendChild(meta);
      li.appendChild(text);
      list.appendChild(li);
    });
  }

  /* ---------- result rendering ---------- */

  function showError(msg) {
    var el = $("form-error");
    el.textContent = msg;
    el.hidden = !msg;
  }

  function showResult(html, ok) {
    var el = $("send-result");
    el.innerHTML = html;
    el.className = "result " + (ok ? "success" : "failure");
    el.hidden = false;
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function setSending(busy) {
    var btn = $("send-button");
    btn.disabled = busy;
    btn.textContent = busy ? "در حال ارسال…" : "ارسال برای همه اعضا";
  }

  /* ---------- send paths ---------- */

  function buildBroadcast() {
    var message = $("message").value.trim();
    var schedule = parseSchedule();
    if (schedule.error) return { error: schedule.error };
    if (!message) return { error: "متن خبر را بنویسید." };
    if (message.length > MAX_MESSAGE) return { error: "متن خبر حداکثر ۱۰۰۰ حرف می‌تواند باشد." };
    return { payload: { message: message, sendDateTime: schedule.value } };
  }

  function sendDryRun(payload) {
    var parts = smsParts(payload.message);
    var count = recipientCount();
    var names = recipientNames();
    var sched = payload.sendDateTime
      ? new Date(payload.sendDateTime * 1000).toLocaleString(FA)
      : "فوری";
    var html = '<div class="result-title">تست خشک — هیچ پیامی ارسال نشد</div>' +
      "<p>گیرنده‌ها (" + fa(count) + " نفر): " + escapeHtml(names.join("، ") || "—") + "</p>" +
      "<p>متن: " + escapeHtml(payload.message) + "</p>" +
      "<p>بخش پیامک: " + fa(parts) + " — تخمین اعتبار: " + fa(parts * count) + "</p>" +
      "<p>زمان ارسال: " + escapeHtml(sched) + "</p>";
    showResult(html, true);
    logEvent("success", "تست خشک انجام شد", fa(count) + " گیرنده — " + fa(parts) + " بخش پیامک");
    addHistory({
      time: new Date().toISOString(),
      mode: "bulk",
      count: count,
      snippet: payload.message.slice(0, 60),
      ref: "dry-run",
      cost: parts * count,
      status: "تست خشک"
    });
  }

  function sendViaGitHub(payload, settings) {
    if (!settings.owner || !settings.repo) {
      showError("برای روش GitHub Actions، نام کاربری و مخزن را در تنظیمات وارد کنید.");
      return;
    }
    if (!classmates.length) {
      showError("فایل classmates.json خالی است؛ اول نام هم‌کلاسی‌ها را در آن بنویسید.");
      return;
    }
    var ghPayload = {
      mode: "bulk",
      recipients: classmates.map(function (c) { return c.id; }),
      message: payload.message,
      templateId: null,
      parameters: [],
      sendDateTime: payload.sendDateTime
    };
    var summary = "bulk to " + classmates.length + " recipients";
    var human = "ارسال پیامک به هم‌کلاسی‌ها\n" +
      "روش: گروهی (خبر همگانی)\n" +
      "گیرنده‌ها (" + classmates.length + " نفر): " + recipientNames().join("، ") + "\n" +
      "متن: " + payload.message + "\n" +
      "زمان: " + (payload.sendDateTime ? new Date(payload.sendDateTime * 1000).toLocaleString(FA) : "فوری") + "\n";
    var body = human + "\n```json\n" + JSON.stringify(ghPayload, null, 2) + "\n```\n";
    var params = new URLSearchParams({
      title: "send-sms: " + summary,
      body: body,
      labels: "send-sms"
    });
    var url = "https://github.com/" + encodeURIComponent(settings.owner) + "/" +
      encodeURIComponent(settings.repo) + "/issues/new?" + params.toString();
    window.open(url, "_blank", "noopener");
    showResult(
      '<div class="result-title">Issue ساخته شد — یک قدم مانده</div>' +
      "<p>برگه ساخت Issue در گیت‌هاب باز شد. دکمه <b>Submit new issue</b> را بزنید تا گردش‌کار (workflow) پیامک را بفرستد؛ نتیجه به‌صورت کامنت در همان Issue نوشته می‌شود و Issue بسته می‌شود.</p>",
      true
    );
    logEvent("info", "Issue گیت‌هاب باز شد", fa(classmates.length) + " گیرنده");
    addHistory({
      time: new Date().toISOString(),
      mode: "bulk",
      count: classmates.length,
      snippet: payload.message.slice(0, 60),
      ref: "github-issue",
      cost: null,
      status: "Issue ثبت شد"
    });
  }

  function sendViaWorker(payload, settings, retry) {
    var base = workerBase(settings);
    if (!base) {
      showError("آدرس Worker را در تنظیمات وارد کنید.");
      return;
    }
    setSending(true);
    fetch(base + "/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: payload.message,
        sendDateTime: payload.sendDateTime,
        password: settings.workerPassword || ""
      })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
      .then(function (res) {
        setSending(false);
        var data = res.data;
        if (!data.ok) {
          if (data.error === "wrong_password" && !retry) {
            var det = $("send-password-details");
            det.open = true;
            $("send-password").disabled = false;
            $("send-with-password").disabled = false;
            $("send-password").focus();
            showError("برای ارسال، رمز لازم است. رمز را وارد کن و «ارسال با رمز» را بزن.");
            logEvent("warn", "ارسال انجام نشد", "رمز ارسال لازم است");
          } else {
            showError(workerErrorText(data, "ارسال ناموفق بود (HTTP " + res.status + ")"));
            logEvent("error", "ارسال انجام نشد", workerErrorText(data, "HTTP " + res.status));
          }
          return;
        }
        $("send-password-details").open = false;
        $("send-password").disabled = true;
        $("send-with-password").disabled = true;
        var html = '<div class="result-title">خبر برای همه اعضا ارسال شد</div>' +
          "<p>تعداد اعضا: <b>" + fa(data.total) + "</b> نفر — ارسال‌شده: <b>" + fa(data.sent) + "</b></p>";
        if (Array.isArray(data.packIds) && data.packIds.length) {
          html += "<p>شناسه بسته‌ها (packId): " + data.packIds.map(function (p) {
            return '<b dir="ltr">' + escapeHtml(p) + "</b>";
          }).join("، ") + "</p>";
        }
        if (data.cost != null) html += "<p>اعتبار مصرف‌شده: <b>" + fa(data.cost) + "</b></p>";
        if (data.sent < data.total) {
          html += '<p class="hint">به بعضی شماره‌ها نرسید؛ ممکن است در بلاک‌لیست باشند یا شماره‌شان نامعتبر باشد.</p>';
        }
        showResult(html, true);
        logEvent("success", "خبر ارسال شد", "ارسال‌شده: " + fa(data.sent) + "/" + fa(data.total) + " — اعتبار: " + fa(data.cost != null ? data.cost : 0));
        addHistory({
          time: new Date().toISOString(),
          mode: "bulk",
          count: data.total,
          snippet: payload.message.slice(0, 60),
          ref: (data.packIds && data.packIds[0]) || "",
          cost: data.cost != null ? data.cost : null,
          status: "ارسال شد"
        });
      })
      .catch(function (err) {
        setSending(false);
        showResult('<div class="result-title">خطای شبکه</div><p>ارتباط با Worker برقرار نشد: ' + escapeHtml(err.message) + "</p>", false);
        logEvent("error", "ارسال انجام نشد", "ارتباط با Worker برقرار نشد: " + err.message);
      });
  }

  /* ---------- service status check ---------- */

  function setStatusBusy(busy) {
    var btn = $("check-status");
    btn.disabled = busy;
    btn.textContent = busy ? "در حال بررسی…" : "بررسی وضعیت سرویس";
  }

  function statusRow(ok, label, detail) {
    return '<div class="status-row ' + (ok ? "ok" : "bad") + '">' +
      '<span class="status-mark">' + (ok ? "✓" : "✗") + "</span>" +
      "<span>" + label + (detail ? ' — <span class="muted">' + detail + "</span>" : "") + "</span></div>";
  }

  function onCheckStatus() {
    var settings = loadSettings();
    var base = workerBase(settings);
    var list = $("status-list");
    var errEl = $("status-error");
    errEl.hidden = true;
    list.hidden = true;
    if (!base) {
      errEl.textContent = "آدرس Worker وارد نشده؛ اول آن را در بخش تنظیمات (پایین صفحه) وارد کن.";
      errEl.hidden = false;
      return;
    }
    setStatusBusy(true);
    logEvent("info", "بررسی وضعیت سرویس", base);
    fetch(base + "/status")
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
      .then(function (res) {
        setStatusBusy(false);
        if (!res.data.ok) {
          if (res.data.error === "not_found") {
            errEl.textContent = "ورکر قدیمی است و مسیر بررسی وضعیت را ندارد؛ setup.bat را اجرا کن تا ورکر به‌روز شود.";
            logEvent("error", "بررسی وضعیت سرویس انجام نشد", "ورکر قدیمی است (مسیر /status ندارد)");
          } else {
            errEl.textContent = workerErrorText(res.data, "بررسی وضعیت انجام نشد (HTTP " + res.status + ")");
            logEvent("error", "بررسی وضعیت سرویس انجام نشد", workerErrorText(res.data, "HTTP " + res.status));
          }
          errEl.hidden = false;
          return;
        }
        var d = res.data;
        var html = "";
        html += statusRow(true, "آدرس Worker", "پاسخ می‌دهد — " + fa(d.members) + " عضو");
        if (!d.apiKeyConfigured) {
          html += statusRow(false, "کلید API", "ثبت نشده است");
        } else if (d.apiKeyValid === true) {
          html += statusRow(true, "کلید API", "معتبر است");
        } else if (d.apiKeyValid === false) {
          html += statusRow(false, "کلید API", "نامعتبر است — کلید کامل را از بخش توسعه‌دهندگان پنل sms.ir کپی کن");
        } else {
          var why = d.smsirError === "smsir_unreachable"
            ? "ارتباط با sms.ir برقرار نشد"
            : "پاسخ غیرمنتظره از sms.ir";
          html += statusRow(false, "کلید API", why);
        }
        html += statusRow(
          !!d.lineConfigured,
          "شماره خط فرستنده",
          d.lineConfigured ? "ثبت شده است" : "ثبت نشده است"
        );
        list.innerHTML = html;
        list.hidden = false;
        logEvent(
          "success",
          "بررسی وضعیت سرویس",
          "کلید API: " + (d.apiKeyValid === true ? "معتبر" : d.apiKeyValid === false ? "نامعتبر" : "بررسی نشد") +
          " — شماره خط: " + (d.lineConfigured ? "ثبت شده" : "ثبت نشده") +
          " — " + fa(d.members) + " عضو"
        );
      })
      .catch(function (err) {
        setStatusBusy(false);
        errEl.textContent = "ارتباط با Worker برقرار نشد: " + err.message + " — اگر VPN خاموش است، ممکن است آدرس Worker از این شبکه در دسترس نباشد.";
        errEl.hidden = false;
        logEvent("error", "بررسی وضعیت سرویس انجام نشد", "ارتباط با Worker برقرار نشد: " + err.message);
      });
  }

  function onSend() {
    showError("");
    var built = buildBroadcast();
    if (built.error) { showError(built.error); return; }
    var payload = built.payload;
    var settings = saveSettings();
    logEvent("info", "ارسال خبر", fa(recipientCount()) + " گیرنده — " + fa(payload.message.length) + " کاراکتر");
    if (settings.backend === "dry") sendDryRun(payload);
    else if (settings.backend === "github") sendViaGitHub(payload, settings);
    else sendViaWorker(payload, settings, false);
  }

  function onSendWithPassword() {
    var settings = saveSettings();
    settings.workerPassword = $("send-password").value;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {}
    $("worker-password").value = settings.workerPassword;
    onSend();
  }

  /* ---------- professional log ---------- */

  var LOG_KEY = "sms_log_v1";
  var LOG_MAX = 100;

  function loadLog() {
    try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; }
    catch (e) { return []; }
  }

  function saveLog(items) {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(items)); } catch (e) {}
  }

  /* level: info | success | error | warn. Newest first, kept in localStorage. */
  function logEvent(level, message, detail) {
    var items = loadLog();
    items.unshift({
      time: new Date().toISOString(),
      level: level,
      message: message,
      detail: detail || ""
    });
    items = items.slice(0, LOG_MAX);
    saveLog(items);
    renderLog();
  }

  function renderLog() {
    var items = loadLog();
    var list = $("log-list");
    $("log-empty").hidden = items.length > 0;
    list.innerHTML = "";
    items.forEach(function (entry) {
      var row = document.createElement("div");
      row.className = "log-entry log-" + entry.level;
      var time = document.createElement("span");
      time.className = "log-time";
      time.textContent = new Date(entry.time).toLocaleTimeString(FA);
      time.dir = "ltr";
      var msg = document.createElement("span");
      msg.className = "log-msg";
      msg.textContent = entry.message + (entry.detail ? " — " + entry.detail : "");
      row.appendChild(time);
      row.appendChild(msg);
      list.appendChild(row);
    });
  }

  function copyLog() {
    var items = loadLog();
    var text = items.map(function (e) {
      return "[" + new Date(e.time).toLocaleString(FA) + "] " + e.level.toUpperCase() + ": " +
        e.message + (e.detail ? " — " + e.detail : "");
    }).join("\n") || "لاگ خالی است.";
    var btn = $("copy-log");
    function done(ok) {
      btn.textContent = ok ? "کپی شد ✓" : "کپی نشد";
      setTimeout(function () { btn.textContent = "کپی لاگ"; }, 2000);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        done(ok);
      } catch (e) { done(false); }
    }
  }

  /* ---------- init ---------- */

  function init() {
    var boot = loadSettings();
    logEvent("info", "سایت بارگذاری شد", workerBase(boot) ? "Worker: " + workerBase(boot) : "آدرس Worker تنظیم نشده");
    applySettings(boot);
    loadClassmates();
    renderHistory();
    renderLog();
    initTemplates();

    $("register-button").addEventListener("click", onRegister);
    $("refresh-members").addEventListener("click", loadMembers);
    $("message").addEventListener("input", updateStats);
    $("send-button").addEventListener("click", onSend);
    $("check-status").addEventListener("click", onCheckStatus);
    $("send-with-password").addEventListener("click", onSendWithPassword);
    $("copy-log").addEventListener("click", copyLog);
    $("clear-log").addEventListener("click", function () {
      saveLog([]);
      renderLog();
    });
    $("clear-history").addEventListener("click", function () {
      saveHistory([]);
      renderHistory();
    });
    document.querySelectorAll('input[name="backend"]').forEach(function (r) {
      r.addEventListener("change", onBackendChange);
    });
    ["gh-owner", "gh-repo", "worker-url", "worker-password"].forEach(function (id) {
      $(id).addEventListener("change", function () {
        saveSettings();
        if (id === "worker-url") loadMembers();
      });
    });
    updateStats();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
