/* AI 비서실 웹 앱
   - Google 로그인 → 30일 세션 토큰(localStorage) → /api/messages 폴링
   - 사진은 canvas 로 800px JPEG 압축 후 Base64 로 전송
   - 25초 자동 폴링, 회의 진행 중에는 8초
*/
(function () {
  "use strict";

  const CFG = Object.assign(
    {
      API_BASE: "",
      GOOGLE_CLIENT_ID: "",
      OFFICE_NAME: "AI 비서실",
      USER_NAME: "방장님",
      POLL_INTERVAL_MS: 25000,
      MEETING_POLL_INTERVAL_MS: 8000,
      MAX_IMAGE_SIZE: 800,
      JPEG_QUALITY: 0.82,
    },
    window.AI_OFFICE_CONFIG || {}
  );

  const LS = {
    api: "ai_office_api_base",
    client: "ai_office_client_id",
    token: "ai_office_token",
    email: "ai_office_email",
    turns: "ai_office_meeting_turns",
    cross: "ai_office_cross_check",
  };

  const PALETTES = [
    { bg: "#fdf4ff", line: "#f5d0fe", badge: "#fae8ff", badgeFg: "#a21caf" },
    { bg: "#f0fdf4", line: "#dcfce7", badge: "#dcfce7", badgeFg: "#15803d" },
    { bg: "#fff7ed", line: "#ffedd5", badge: "#ffedd5", badgeFg: "#c2410c" },
    { bg: "#f5f3ff", line: "#ede9fe", badge: "#ede9fe", badgeFg: "#6d28d9" },
    { bg: "#f0f9ff", line: "#e0f2fe", badge: "#e0f2fe", badgeFg: "#0369a1" },
  ];
  const GEMINI_PALETTE = { bg: "#f3f8ff", line: "#d7e6ff", badge: "#e8f0fe", badgeFg: "#1a73e8" };
  // 내장 Gemini 는 화면에서 '제메이'로 부른다. 옛 이름으로 남은 기록도 같이 '제메이'로 보여 준다.
  const GEMINI_NAME = "제메이";
  const GEMINI_SOURCES = ["gemini", "제메이", "제미나이", "제미니", "젬", "gem"];
  // 내장 Claude 는 화면에서 '클로드'로 부른다.
  const CLAUDE_PALETTE = { bg: "#fdf6f1", line: "#f3d9c9", badge: "#fbe8dc", badgeFg: "#b4532a" };
  const CLAUDE_NAME = "클로드";
  const CLAUDE_SOURCES = ["claude", "클로드", "클"];

  const state = {
    apiBase: "",
    clientId: "",
    token: "",
    email: "",
    messages: [],
    agents: [],
    assistants: [],
    meetings: [],
    meetingTurns: 0,
    crossCheck: false,
    imageData: null,
    sending: false,
    online: false,
    renderSig: "",
    pollTimer: null,
    lastSync: null,
  };

  const $ = (id) => document.getElementById(id);
  const el = {};
  const EMPTY_HTML =
    '<div class="empty" id="emptyState">' +
    '<p class="empty-title">비서실이 조용해요.</p>' +
    '<p class="empty-sub">아래에 말을 걸어 보세요. @멘션으로 특정 AI만 부를 수 있어요.</p>' +
    "</div>";

  /* ── 유틸 ─────────────────────────────────────────────── */
  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stripTrailingSlash(url) {
    return String(url || "").trim().replace(/\/+$/, "");
  }

  function isGeminiSource(source) {
    return GEMINI_SOURCES.indexOf(String(source == null ? "" : source).trim().toLowerCase()) >= 0;
  }

  function isClaudeSource(source) {
    return CLAUDE_SOURCES.indexOf(String(source == null ? "" : source).trim().toLowerCase()) >= 0;
  }

  function speakerLabel(source) {
    if (!source || source === "user") return CFG.USER_NAME;
    if (isGeminiSource(source)) return GEMINI_NAME;
    if (isClaudeSource(source)) return CLAUDE_NAME;
    if (source === "system") return "시스템";
    return source;
  }

  function paletteFor(source) {
    if (isGeminiSource(source)) return GEMINI_PALETTE;
    if (isClaudeSource(source)) return CLAUDE_PALETTE;
    let hash = 0;
    const text = String(source || "");
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) % 9973;
    return PALETTES[hash % PALETTES.length];
  }

  function timeLabel(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  let toastTimer = null;
  function toast(message, kind) {
    const node = $("toast");
    node.textContent = message;
    node.className = "toast" + (kind ? " " + kind : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.add("hidden"), 2600);
  }

  function setLoginStatus(text, kind) {
    const node = $("loginStatus");
    node.textContent = text || "";
    node.className = "hint" + (kind ? " " + kind : "");
  }

  function setOnline(online, text) {
    state.online = online;
    const dot = $("connDot");
    dot.className = "conn-dot " + (online ? "online" : "offline");
    $("connText").textContent =
      text || (online ? "연결됨 · 25초마다 새로고침" : "연결 끊김 · 🔄 눌러 재시도");
  }

  /* ── API ──────────────────────────────────────────────── */
  async function api(path, options) {
    const opts = options || {};
    let url = state.apiBase + path;
    if (opts.params) {
      const qs = new URLSearchParams(opts.params).toString();
      if (qs) url += "?" + qs;
    }
    const headers = { "Content-Type": "application/json" };
    if (state.token) {
      headers.Authorization = "Bearer " + state.token;
      headers["X-Session-Token"] = state.token;
    }
    let response;
    try {
      response = await fetch(url, {
        method: opts.method || "GET",
        headers: headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        credentials: "include",
        cache: "no-store",
      });
    } catch (error) {
      setOnline(false);
      throw new Error("서버에 연결하지 못했어요. 네트워크나 서버 주소를 확인해 주세요.");
    }

    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }

    if (response.status === 401) {
      if (state.token && path !== "/api/auth/google") handleUnauthorized();
      throw new Error((data && data.detail) || "로그인이 만료됐어요. 다시 로그인해 주세요.");
    }
    if (!response.ok) {
      const detail = data && (data.detail || data.message);
      throw new Error(typeof detail === "string" ? detail : "요청이 실패했어요 (" + response.status + ")");
    }
    return data;
  }

  function handleUnauthorized() {
    state.token = "";
    localStorage.removeItem(LS.token);
    stopPolling();
    showLogin("다시 로그인해 주세요.");
  }

  /* ── 화면 전환 ────────────────────────────────────────── */
  function showLogin(message) {
    $("chatView").classList.add("hidden");
    $("loginView").classList.remove("hidden");
    $("gateTitle").textContent = CFG.OFFICE_NAME || "AI 비서실";
    $("officeTitle").textContent = CFG.OFFICE_NAME || "AI 비서실";
    if (message) setLoginStatus(message);
    renderGoogleButton();
  }

  function enterChat() {
    $("loginView").classList.add("hidden");
    $("chatView").classList.remove("hidden");
    $("officeTitle").textContent = CFG.OFFICE_NAME || "AI 비서실";
    $("accountLabel").textContent = state.email ? state.email + " 로그인됨" : "";
    startPolling();
    refresh({ announce: true });
  }

  /* ── Google 로그인 ───────────────────────────────────── */
  function loadGsiScript() {
    if (document.getElementById("gsi-script") || (window.google && window.google.accounts)) return;
    const script = document.createElement("script");
    script.id = "gsi-script";
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onerror = function () {
      setLoginStatus("Google 로그인 스크립트를 불러오지 못했어요. 네트워크 확인 후 새로고침해 주세요.", "error");
    };
    document.head.appendChild(script);
  }

  function renderGoogleButton() {
    if (!state.clientId) {
      setLoginStatus("Google Client ID가 아직 없어요. 아래 ‘서버 주소 · Client ID 설정’을 눌러 넣어 주세요.", "error");
      return;
    }
    loadGsiScript();
    let tries = 0;
    const timer = setInterval(function () {
      tries += 1;
      if (window.google && window.google.accounts && window.google.accounts.id) {
        clearInterval(timer);
        try {
          window.google.accounts.id.initialize({
            client_id: state.clientId,
            callback: onGoogleCredential,
            auto_select: false,
            ux_mode: "popup",
          });
          const host = $("gsiButton");
          host.innerHTML = "";
          window.google.accounts.id.renderButton(host, {
            type: "standard",
            theme: "outline",
            size: "large",
            text: "signin_with",
            shape: "pill",
            locale: "ko",
          });
          setLoginStatus(state.apiBase ? "서버: " + state.apiBase : "서버 주소를 먼저 설정해 주세요.");
        } catch (error) {
          setLoginStatus("Google 로그인 초기화에 실패했어요: " + error.message, "error");
        }
      } else if (tries > 40) {
        clearInterval(timer);
        setLoginStatus("Google 로그인을 준비하지 못했어요. 새로고침하거나 설정을 확인해 주세요.", "error");
      }
    }, 250);
  }

  async function onGoogleCredential(response) {
    if (!response || !response.credential) {
      setLoginStatus("Google 로그인 응답이 비어 있어요.", "error");
      return;
    }
    setLoginStatus("확인 중…");
    try {
      const data = await api("/api/auth/google", {
        method: "POST",
        body: { credential: response.credential },
      });
      state.token = data.token;
      state.email = data.email;
      localStorage.setItem(LS.token, data.token);
      localStorage.setItem(LS.email, data.email);
      setLoginStatus("");
      enterChat();
      toast("비서실에 입장했어요", "ok");
    } catch (error) {
      setLoginStatus(error.message, "error");
    }
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch (error) {
      /* 서버가 꺼져 있어도 로컬 세션은 지운다 */
    }
    state.token = "";
    state.email = "";
    localStorage.removeItem(LS.token);
    localStorage.removeItem(LS.email);
    state.messages = [];
    stopPolling();
    closeSettings();
    showLogin("로그아웃했어요.");
  }

  /* ── 폴링 ─────────────────────────────────────────────── */
  function nextDelay() {
    const running = state.meetings && state.meetings.length > 0;
    return running ? CFG.MEETING_POLL_INTERVAL_MS : CFG.POLL_INTERVAL_MS;
  }

  function startPolling() {
    stopPolling();
    const tick = async function () {
      await refresh({ silent: true });
      if (state.token) state.pollTimer = setTimeout(tick, nextDelay());
    };
    state.pollTimer = setTimeout(tick, nextDelay());
  }

  function stopPolling() {
    if (state.pollTimer) clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }

  async function refresh(options) {
    const opts = options || {};
    if (!state.token) return;
    const refreshBtn = $("refreshBtn");
    if (!opts.silent) refreshBtn.classList.add("spin");
    try {
      const data = await api("/api/messages", { params: { limit: "200" } });
      state.messages = data.messages || [];
      state.agents = data.agents || [];
      state.assistants = data.assistants || [];
      state.meetings = data.meetings || [];
      state.lastSync = new Date();
      setOnline(
        true,
        state.meetings.length
          ? "회의 진행 중 · " + nextDelay() / 1000 + "초마다 새로고침"
          : "연결됨 · 25초마다 새로고침"
      );
      render();
      renderChips();
      if (opts.announce) {
        /* 첫 진입은 조용히 */
      }
    } catch (error) {
      setOnline(false, "연결 끊김 · " + error.message);
      if (!opts.silent) toast(error.message, "err");
    } finally {
      refreshBtn.classList.remove("spin");
    }
  }

  /* ── 렌더링 ───────────────────────────────────────────── */
  function messageSignature() {
    return state.messages
      .map(function (row) {
        return row.id + ":" + row.status + ":" + (row.reply ? row.reply.length : 0) + ":" + (row.image_data ? 1 : 0);
      })
      .join("|") + (state.sending ? "|typing" : "");
  }

  function render() {
    const signature = messageSignature() + "|" + state.meetings.map((m) => m.id + m.status + m.done_turns).join(",");
    if (signature === state.renderSig) return;
    state.renderSig = signature;

    const box = $("messages");
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;

    let html = "";
    (state.meetings || []).forEach(function (meeting) {
      if (meeting.status !== "running") return;
      html +=
        '<div class="msg sys"><div class="bubble">🗓️ ' +
        escapeHtml(meeting.turns) +
        "턴 회의 진행 중 · " +
        escapeHtml(meeting.done_turns) +
        "/" +
        escapeHtml(meeting.turns) +
        "턴" +
        (meeting.waiting_for ? " · " + escapeHtml(meeting.waiting_for) + " 답변 대기" : "") +
        "</div></div>";
    });

    state.messages.forEach(function (row) {
      html += renderMessage(row);
    });

    if (state.sending) {
      html +=
        '<div class="msg ai"><div class="msg-head"><span class="badge" style="--badge-bg:#e8f0fe;--badge-fg:#1a73e8">비서실</span>' +
        '</div><div class="bubble typing"><i></i><i></i><i></i></div></div>';
    }

    box.innerHTML = html || EMPTY_HTML;
    if (nearBottom) {
      box.scrollTop = box.scrollHeight;
      requestAnimationFrame(function () {
        box.scrollTop = box.scrollHeight;
      });
      setTimeout(function () {
        // 사진이 늦게 로드되면 높이가 늘어난다 — 여전히 바닥 근처일 때만 따라간다
        if (box.scrollHeight - box.scrollTop - box.clientHeight < 400) {
          box.scrollTop = box.scrollHeight;
        }
      }, 350);
    }
  }

  function renderMessage(row) {
    const source = row.source || "user";
    const isUser = source === "user";
    const isPending = row.status === "pending" && !row.reply;
    const isError = row.status === "error" && !row.reply;

    if (isPending || isError) {
      const text = isPending
        ? "⏳ " + speakerLabel(source) + " 답변 대기 중…"
        : "⚠️ " + speakerLabel(source) + " 응답이 없어요" + (row.meta && row.meta.error ? " (" + row.meta.error + ")" : "");
      return '<div class="msg sys"><div class="bubble">' + escapeHtml(text) + "</div></div>";
    }

    const palette = paletteFor(source);
    const rawBody = row.reply || row.message || "";
    const body = rawBody === "(사진)" ? "" : rawBody;
    const stamp = timeLabel(row.created_at);
    const meta = row.meta || {};
    const meetingTag =
      row.meeting_id && meta.turn
        ? '<span class="meeting-tag">회의 ' + escapeHtml(meta.turn) + "/" + escapeHtml(meta.turns || 0) + "턴</span>"
        : "";
    const photo = row.image_data
      ? '<img class="photo" alt="첨부 사진" src="' +
        escapeHtml(row.image_data) +
        '" data-photo="' +
        escapeHtml(row.image_data) +
        '" />'
      : "";

    const statusPill = statusMarkup(row);

    if (isUser) {
      return (
        '<div class="msg user">' +
        '<div class="msg-head"><span class="stamp">' +
        escapeHtml(stamp) +
        "</span><span class=\"badge\" style=\"--badge-bg:#dbeafe;--badge-fg:#1d4ed8\">" +
        escapeHtml(CFG.USER_NAME) +
        "</span></div>" +
        '<div class="bubble">' +
        photo +
        escapeHtml(body) +
        "</div>" +
        (statusPill ? '<div class="msg-foot">' + statusPill + "</div>" : "") +
        "</div>"
      );
    }

    return (
      '<div class="msg ai">' +
      '<div class="msg-head"><span class="badge" style="--badge-bg:' +
      palette.badge +
      ";--badge-fg:" +
      palette.badgeFg +
      '">' +
      escapeHtml(speakerLabel(source)) +
      "</span>" +
      (meetingTag || "") +
      '<span class="stamp">' +
      escapeHtml(stamp) +
      "</span></div>" +
      '<div class="bubble" style="--bubble-bg:' +
      palette.bg +
      ";--bubble-line:" +
      palette.line +
      '">' +
      photo +
      escapeHtml(body) +
      "</div>" +
      (statusPill ? '<div class="msg-foot">' + statusPill + "</div>" : "") +
      "</div>"
    );
  }

  function statusMarkup(row) {
    const status = row.status || "done";
    if (status === "draft") {
      return (
        '<span class="status-pill draft">초안</span>' +
        '<button class="approve-btn" data-approve="' +
        escapeHtml(row.id) +
        '" type="button">ㅇㅋ 승인</button>'
      );
    }
    if (status === "approved") return '<span class="status-pill approved">승인됨 · 실행 대기</span>';
    if (status === "running") return '<span class="status-pill">실행 중</span>';
    if (status === "error") return '<span class="status-pill error">응답 없음</span>';
    if (status === "pending") return '<span class="status-pill pending">대기 중</span>';
    return "";
  }

  function renderChips() {
    const chips = [];
    const seen = new Set();
    function add(label, source, extra) {
      const key = label.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      chips.push(Object.assign({ label: label, source: source, active: true }, extra || {}));
    }
    state.agents.forEach(function (agent) {
      const tags = agent.tags || [];
      const tag = tags.find(function (value) {
        return value && value !== agent.name;
      }) || agent.name;
      add("@" + tag, agent.name);
    });
    const assistants = state.assistants && state.assistants.length
      ? state.assistants
      : [
          { name: "gemini", display_name: GEMINI_NAME, active: true },
          { name: "claude", display_name: CLAUDE_NAME, active: null },
        ];
    assistants.forEach(function (assistant) {
      const name = assistant.display_name || speakerLabel(assistant.name);
      const inactive = assistant.active === false;
      add("@" + name, assistant.name, {
        active: !inactive,
        title: inactive
          ? name + " — API 키를 설정하면 바로 답해요"
          : name + "에게 멘션",
      });
    });
    add("@미소", "미소");

    $("mentionChips").innerHTML = chips
      .map(function (chip) {
        return (
          '<button class="chip' +
          (chip.source === "gemini" ? " gemini" : "") +
          (chip.source === "claude" ? " claude" : "") +
          (chip.active === false ? " inactive" : "") +
          '" type="button" data-mention="' +
          escapeHtml(chip.label) +
          '"' +
          (chip.title ? ' title="' + escapeHtml(chip.title) + '"' : "") +
          ">" +
          escapeHtml(chip.label) +
          "</button>"
        );
      })
      .join("");
  }

  /* ── 입력 / 전송 ──────────────────────────────────────── */
  function insertMention(label) {
    const input = $("input");
    const start = input.selectionStart == null ? input.value.length : input.selectionStart;
    const end = input.selectionEnd == null ? input.value.length : input.selectionEnd;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    const pad = before && !/\s$/.test(before) ? " " : "";
    input.value = before + pad + label + " " + after;
    const caret = (before + pad + label + " ").length;
    input.focus();
    input.setSelectionRange(caret, caret);
    autoGrow();
  }

  function autoGrow() {
    const input = $("input");
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 120) + "px";
  }

  function clearAttachment() {
    state.imageData = null;
    $("attachPreview").classList.add("hidden");
    $("attachImg").removeAttribute("src");
    $("fileInput").value = "";
  }

  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type)) {
        reject(new Error("이미지 파일만 첨부할 수 있어요."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = function () {
        reject(new Error("사진을 읽지 못했어요."));
      };
      reader.onload = function () {
        const image = new Image();
        image.onerror = function () {
          reject(new Error("사진을 열지 못했어요. 다른 사진으로 시도해 주세요."));
        };
        image.onload = function () {
          let width = image.width;
          let height = image.height;
          const max = CFG.MAX_IMAGE_SIZE || 800;
          const ratio = Math.min(1, max / Math.max(width, height));
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));

          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(image, 0, 0, width, height);
          const dataUrl = canvas.toDataURL("image/jpeg", CFG.JPEG_QUALITY || 0.82);
          resolve({ dataUrl: dataUrl, width: width, height: height });
        };
        image.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  async function sendMessage() {
    const input = $("input");
    const text = input.value.trim();
    const image = state.imageData;
    if (!text && !image) {
      toast("할 말이나 사진을 먼저 넣어 주세요", "err");
      return;
    }
    if (state.sending) return;
    if (!state.online && !state.token) return;

    state.sending = true;
    $("sendBtn").disabled = true;
    const localRow = {
      id: "local-" + Date.now(),
      source: "user",
      message: text || "(사진)",
      status: "sending",
      created_at: new Date().toISOString(),
      image_data: image,
      meta: {},
    };
    state.messages.push(localRow);
    state.renderSig = "";
    render();

    input.value = "";
    autoGrow();
    clearAttachment();

    try {
      const payload = { message: text, meeting_turns: state.meetingTurns || 0 };
      if (image) payload.image_data = image;
      if (state.crossCheck) payload.cross_check = true;
      const result = await api("/api/messages", { method: "POST", body: payload });

      state.messages = state.messages.filter((row) => row.id !== localRow.id);
      state.renderSig = "";
      if (result && result.meeting) {
        toast(result.meeting.turns + "턴 회의를 시작했어요", "ok");
      } else if (result && result.pending && result.pending.length) {
        toast(result.pending.map((row) => row.source).join(", ") + "에게도 넘겼어요", "ok");
      }
      await refresh({ silent: true });
      if (state.meetings.length && !state.pollTimer) startPolling();
    } catch (error) {
      state.messages = state.messages.filter((row) => row.id !== localRow.id);
      state.renderSig = "";
      render();
      input.value = text;
      if (image) {
        state.imageData = image;
        $("attachImg").src = image;
        $("attachPreview").classList.remove("hidden");
      }
      toast(error.message, "err");
    } finally {
      state.sending = false;
      $("sendBtn").disabled = false;
      state.renderSig = "";
      render();
    }
  }

  async function approve(messageId) {
    try {
      await api("/api/messages/" + encodeURIComponent(messageId) + "/status", {
        method: "PATCH",
        body: { status: "approved", note: "ㅇㅋ" },
      });
      toast("승인했어요 — 실행 대기로 넘겼습니다", "ok");
      state.renderSig = "";
      await refresh({ silent: true });
    } catch (error) {
      toast(error.message, "err");
    }
  }

  /* ── 설정 ─────────────────────────────────────────────── */
  function openSettings() {
    $("apiBaseInput").value = state.apiBase;
    $("clientIdInput").value = state.clientId;
    $("settingsStatus").textContent = state.token ? "로그인됨: " + state.email : "로그인 전";
    $("settingsStatus").className = "hint" + (state.token ? " ok" : "");
    $("accountLabel").textContent = state.email ? state.email : "로그인 전";
    $("settingsModal").classList.remove("hidden");
  }

  function closeSettings() {
    $("settingsModal").classList.add("hidden");
  }

  async function testConnection() {
    const base = stripTrailingSlash($("apiBaseInput").value);
    const status = $("settingsStatus");
    if (!base) {
      status.textContent = "Relay 서버 주소를 먼저 넣어 주세요.";
      status.className = "hint error";
      return;
    }
    status.textContent = "확인 중…";
    status.className = "hint";
    try {
      const response = await fetch(base + "/health", { cache: "no-store" });
      const data = await response.json();
      if (response.ok && data.ok) {
        status.textContent = "서버 정상 · DB " + data.db + " · 모델 " + (data.model || "-");
        status.className = "hint ok";
      } else {
        status.textContent = "서버 응답 이상: " + JSON.stringify(data);
        status.className = "hint error";
      }
    } catch (error) {
      status.textContent = "연결 실패: " + error.message;
      status.className = "hint error";
    }
  }

  function saveSettings() {
    const base = stripTrailingSlash($("apiBaseInput").value);
    const clientId = $("clientIdInput").value.trim();
    state.apiBase = base;
    state.clientId = clientId;
    localStorage.setItem(LS.api, base);
    localStorage.setItem(LS.client, clientId);
    $("settingsStatus").textContent = "저장했어요. 화면을 새로 준비합니다…";
    $("settingsStatus").className = "hint ok";
    closeSettings();
    boot();
  }

  /* ── 이벤트 연결 ──────────────────────────────────────── */
  function bindEvents() {
    $("sendBtn").addEventListener("click", sendMessage);
    $("input").addEventListener("input", autoGrow);
    $("input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendMessage();
      }
    });
    $("refreshBtn").addEventListener("click", function () {
      refresh({ announce: false });
    });
    $("settingsBtn").addEventListener("click", openSettings);
    $("gateSettingsBtn").addEventListener("click", openSettings);
    $("closeSettings").addEventListener("click", closeSettings);
    $("saveSettings").addEventListener("click", saveSettings);
    $("testConnBtn").addEventListener("click", testConnection);
    $("logoutBtn").addEventListener("click", logout);
    $("settingsModal").addEventListener("click", function (event) {
      if (event.target === $("settingsModal")) closeSettings();
    });

    $("meetingSelect").addEventListener("change", function (event) {
      state.meetingTurns = Number(event.target.value) || 0;
      localStorage.setItem(LS.turns, String(state.meetingTurns));
      if (state.meetingTurns) toast(state.meetingTurns + "턴 회의로 설정했어요", "ok");
    });

    $("crossCheckBtn").addEventListener("click", function () {
      state.crossCheck = !state.crossCheck;
      $("crossCheckBtn").setAttribute("aria-pressed", state.crossCheck ? "true" : "false");
      localStorage.setItem(LS.cross, state.crossCheck ? "1" : "0");
      toast(state.crossCheck ? "교차검증을 켰어요" : "교차검증을 껐어요");
    });

    $("attachBtn").addEventListener("click", function () {
      $("fileInput").click();
    });
    $("fileInput").addEventListener("change", async function (event) {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      if (file.size > 12 * 1024 * 1024) {
        toast("12MB 이하 사진만 첨부할 수 있어요", "err");
        return;
      }
      try {
        const result = await compressImage(file);
        state.imageData = result.dataUrl;
        $("attachImg").src = result.dataUrl;
        $("attachPreview").classList.remove("hidden");
        $("footHint").textContent = "압축됨 · " + result.width + "×" + result.height + " JPEG";
      } catch (error) {
        toast(error.message, "err");
      }
    });
    $("removeAttach").addEventListener("click", function () {
      clearAttachment();
      $("footHint").textContent = "사진은 800px JPEG로 자동 압축돼요";
    });

    $("mentionChips").addEventListener("click", function (event) {
      const button = event.target.closest("[data-mention]");
      if (button) insertMention(button.getAttribute("data-mention"));
    });

    $("messages").addEventListener("click", function (event) {
      const approveBtn = event.target.closest("[data-approve]");
      if (approveBtn) {
        approve(approveBtn.getAttribute("data-approve"));
        return;
      }
      const photo = event.target.closest("[data-photo]");
      if (photo) showPhoto(photo.getAttribute("data-photo"));
    });

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && state.token) {
        refresh({ silent: true });
        startPolling();
      } else {
        stopPolling();
      }
    });
  }

  function showPhoto(src) {
    const overlay = document.createElement("div");
    overlay.className = "photo-overlay";
    overlay.innerHTML = '<img alt="첨부 사진 크게 보기" src="' + escapeHtml(src) + '" />';
    overlay.addEventListener("click", function () {
      overlay.remove();
    });
    document.body.appendChild(overlay);
  }

  /* ── 부팅 ─────────────────────────────────────────────── */
  async function boot() {
    const cachedApi = localStorage.getItem(LS.api);
    const cachedClient = localStorage.getItem(LS.client);
    state.apiBase = stripTrailingSlash(
      cachedApi !== null && cachedApi !== "" ? cachedApi : CFG.API_BASE || ""
    );
    state.clientId =
      cachedClient !== null && cachedClient !== "" ? cachedClient : CFG.GOOGLE_CLIENT_ID || "";
    state.token = localStorage.getItem(LS.token) || "";
    state.email = localStorage.getItem(LS.email) || "";
    state.meetingTurns = Number(localStorage.getItem(LS.turns) || 0) || 0;
    state.crossCheck = localStorage.getItem(LS.cross) === "1";
    $("meetingSelect").value = String(state.meetingTurns);
    $("crossCheckBtn").setAttribute("aria-pressed", state.crossCheck ? "true" : "false");

    // 서버가 알려주는 공개 설정(Client ID)으로 빈칸을 채운다
    if (state.apiBase && !state.clientId) {
      try {
        const response = await fetch(state.apiBase + "/api/auth/config", { cache: "no-store" });
        const data = await response.json();
        if (data && data.google_client_id) state.clientId = data.google_client_id;
        if (data && data.office_name) CFG.OFFICE_NAME = data.office_name;
      } catch (error) {
        /* 서버가 아직 안 떴을 수 있음 */
      }
    }

    if (!state.apiBase) {
      showLogin("Relay 서버 주소가 아직 없어요. ‘서버 주소 · Client ID 설정’에서 넣어 주세요.");
      return;
    }
    if (!state.token) {
      showLogin("Google 계정으로 로그인해 주세요.");
      return;
    }

    setLoginStatus("세션 확인 중…");
    try {
      const verified = await api("/api/auth/verify", { params: { token: state.token } });
      if (verified && verified.ok) {
        state.email = verified.email || state.email;
        enterChat();
      } else {
        showLogin("다시 로그인해 주세요.");
      }
    } catch (error) {
      if (error.message && error.message.indexOf("로그인이 만료") >= 0) {
        showLogin("세션이 만료됐어요. 다시 로그인해 주세요.");
      } else {
        showLogin("서버에 연결하지 못했어요. 주소를 확인하거나 잠시 후 새로고침해 주세요.");
      }
    }
  }

  function init() {
    el.messages = $("messages");
    bindEvents();
    renderChips();
    autoGrow();
    boot();
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("sw.js").catch(function () {
          /* 오프라인 설치 요건용 — 실패해도 앱 동작엔 영향 없음 */
        });
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
