<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>CamGuard Pro — Smart Wireless Monitor</title>
  <script src="https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js"></script>
  <style>
    :root { --bg: #060911; --card: rgba(15, 23, 42, 0.88); --border: rgba(255, 255, 255, 0.12); --primary: #3b82f6; --danger: #ef4444; --success: #10b981; --text: #f8fafc; --muted: #94a3b8; }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, sans-serif; overflow: hidden; }
    .hidden { display: none !important; }
    .setup { min-height: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 20px; background: radial-gradient(circle at 50% 0%, rgba(59, 130, 246, 0.25) 0%, #060911 72%); overflow-y: auto; }
    .top-header { width: 100%; max-width: 440px; display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand-icon { width: 40px; height: 40px; border-radius: 12px; background: linear-gradient(135deg, #3b82f6, #1d4ed8); display: flex; align-items: center; justify-content: center; font-size: 19px; box-shadow: 0 8px 20px rgba(59, 130, 246, 0.4); }
    .brand-title { font-size: 20px; font-weight: 800; }
    .brand-badge { font-size: 10px; font-weight: 700; background: rgba(59, 130, 246, 0.2); color: #60a5fa; padding: 2px 7px; border-radius: 999px; border: 1px solid rgba(59, 130, 246, 0.35); }
    .lang-btn { min-height: 34px; padding: 4px 12px; border-radius: 999px; font-size: 12px; background: rgba(30, 41, 59, 0.9); border: 1px solid var(--border); color: #e2e8f0; cursor: pointer; }
    .card { width: 100%; max-width: 440px; background: var(--card); backdrop-filter: blur(16px); border: 1px solid var(--border); border-radius: 20px; padding: 22px; box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.75); }
    .sub { margin: 0 0 18px; color: var(--muted); font-size: 13.5px; line-height: 1.55; }
    .alert-box { background: rgba(120, 53, 15, 0.45); border: 1px solid rgba(251, 191, 36, 0.45); border-radius: 14px; padding: 14px; margin-bottom: 14px; font-size: 13px; line-height: 1.55; color: #fef3c7; }
    .alert-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
    .btn-amber { background: #f59e0b; border-color: #fbbf24; color: #090d16; font-weight: 700; font-size: 13px; }
    .room-box { display: flex; align-items: center; justify-content: space-between; background: rgba(0, 0, 0, 0.5); border: 1px solid var(--border); border-radius: 14px; padding: 12px 16px; margin-bottom: 14px; }
    .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.8px; color: var(--muted); margin-bottom: 4px; }
    .room-code { font-family: monospace; font-size: 23px; font-weight: 800; letter-spacing: 4px; color: #fff; }
    .url-box { background: rgba(0, 0, 0, 0.4); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-family: monospace; font-size: 12px; color: #cbd5e1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 14px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 14px; }
    button, .btn { min-height: 46px; border-radius: 12px; border: 1px solid var(--border); background: rgba(30, 41, 59, 0.85); color: var(--text); font-weight: 600; font-size: 13.5px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 7px; text-decoration: none; padding: 10px 14px; }
    .btn-primary { width: 100%; background: linear-gradient(135deg, #3b82f6, #2563eb); border: none; color: #fff; font-weight: 700; font-size: 14.5px; }
    .btn-wa { background: rgba(16, 185, 129, 0.16); border-color: rgba(16, 185, 129, 0.35); color: #34d399; }
    .btn-danger { background: var(--danger); border-color: #f87171; color: #fff; }
    .divider { display: flex; align-items: center; text-align: center; margin: 18px 0; color: var(--muted); font-size: 11px; text-transform: uppercase; }
    .divider::before, .divider::after { content: ''; flex: 1; border-bottom: 1px solid var(--border); }
    .divider::before { margin-right: 10px; } .divider::after { margin-left: 10px; }
    .join-row { display: flex; gap: 8px; }
    .join-input { flex: 1; min-width: 0; min-height: 46px; border-radius: 12px; border: 1px solid var(--border); background: rgba(0, 0, 0, 0.5); color: #fff; padding: 8px 14px; font-family: monospace; font-size: 15px; text-transform: uppercase; letter-spacing: 2px; }
    .footer-note { margin-top: 16px; font-size: 11.5px; color: var(--muted); text-align: center; }
    .fullscreen { position: relative; width: 100%; height: 100dvh; background: #000; overflow: hidden; }
    .host-card { position: relative; z-index: 10; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px; text-align: center; background: radial-gradient(circle at center, #111827 0%, #030712 100%); }
    .pulse-ring { width: 72px; height: 72px; border-radius: 50%; background: rgba(239, 68, 68, 0.15); border: 2px solid var(--danger); display: flex; align-items: center; justify-content: center; margin-bottom: 16px; animation: pulse 2s infinite; }
    .pulse-dot { width: 22px; height: 22px; border-radius: 50%; background: var(--danger); }
    @keyframes pulse { 0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.5); } 70% { box-shadow: 0 0 0 20px rgba(239, 68, 68, 0); } 100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); } }
    .blackout { position: fixed; inset: 0; z-index: 100; background: #000; display: flex; flex-direction: column; align-items: center; justify-content: center; color: #334155; font-size: 12px; user-select: none; }
    .status-pill { position: fixed; top: 14px; left: 50%; transform: translateX(-50%); z-index: 30; background: rgba(15, 23, 42, 0.88); border: 1px solid var(--border); border-radius: 999px; padding: 7px 16px; font-size: 12px; font-weight: 600; display: flex; align-items: center; gap: 8px; white-space: nowrap; max-width: 92vw; overflow: hidden; text-overflow: ellipsis; }
    .live-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--success); flex-shrink: 0; }
    .viewer-box { position: fixed; inset: 0; width: 100vw; height: 100dvh; background: #000; z-index: 10; }
    .viewer-box.quarter { inset: auto; right: 12px; bottom: 88px; width: 50vw; height: 50dvh; border-radius: 16px; border: 1px solid rgba(255, 255, 255, 0.25); overflow: hidden; }
    .viewer-box video { width: 100%; height: 100%; object-fit: contain; transition: filter 0.3s ease; }
    .night-mode video { filter: brightness(1.8) contrast(1.35) saturate(0.8); }
    .controls { position: fixed; left: 12px; right: 12px; bottom: 16px; z-index: 30; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; background: rgba(15, 23, 42, 0.78); padding: 10px; border-radius: 18px; border: 1px solid var(--border); }
    .controls button { min-height: 40px; padding: 6px 12px; font-size: 12.5px; border-radius: 10px; }
    .toast { position: fixed; top: 62px; left: 50%; transform: translateX(-50%); z-index: 60; background: #1e293b; border: 1px solid var(--border); color: #fff; border-radius: 999px; padding: 8px 18px; font-size: 12.5px; }
  </style>
</head>
<body>
  <div id="setupView" class="setup hidden">
    <div class="top-header">
      <div class="brand">
        <div class="brand-icon">🛡️</div>
        <div class="brand-title">CamGuard <span class="brand-badge">PRO</span></div>
      </div>
      <button id="langToggleBtn" class="lang-btn" type="button">සිංහල / EN</button>
    </div>
    <div class="card">
      <div id="localFileWarning" class="alert-box hidden">
        <strong>මෙය දුරකථනයේ බාගත වූ ගොනුවකි (Local File)!</strong><br />
        මෙතැනින් කෙලින්ම Share කිරීමට හෝ Camera/Screen පෙන්වීමට නොහැක. පහත බොත්තමෙන් <strong>Tiiny.host</strong> හෝ <strong>Ship.page</strong> වෙත ගොස් <code>index.html</code> Upload කර ලැබෙන <strong>https://</strong> Link එක භාවිතා කරන්න:
        <div class="alert-actions">
          <a class="btn btn-amber" href="https://tiiny.host" target="_blank" rel="noopener noreferrer">Tiiny.host</a>
          <a class="btn" href="https://ship.page" target="_blank" rel="noopener noreferrer">Ship.page</a>
        </div>
      </div>
      <div id="hostedControls">
        <p id="tSub" class="sub">Turn any spare phone into a secure wireless CCTV camera or screen monitor. Send the Host Link to your camera phone.</p>
        <div class="room-box">
          <div>
            <div id="tRoomLbl" class="label">Secure Room ID</div>
            <div id="roomCode" class="room-code"></div>
          </div>
          <button id="regenBtn" type="button" style="min-height:38px;padding:6px 12px;">↻ New</button>
        </div>
        <div id="tHostLinkLbl" class="label">Camera Device Link (Host)</div>
        <div id="invitePreview" class="url-box"></div>
        <div class="grid">
          <button id="waBtn" type="button" class="btn-wa">WhatsApp</button>
          <button id="copyBtn" type="button">Copy Link</button>
        </div>
        <a id="openViewerLink" class="btn btn-primary" href="#">Open Live Monitor (Viewer)</a>
        <div id="tDivider" class="divider">Or Connect as Camera Device</div>
        <div class="join-row">
          <input id="joinRoomInput" class="join-input" type="text" maxlength="12" placeholder="ROOM CODE" />
          <button id="joinAsHostBtn" type="button">Host</button>
        </div>
      </div>
    </div>
    <div id="tFooter" class="footer-note">End-to-End Encrypted WebRTC Stream • No Cloud Storage</div>
  </div>

  <div id="hostView" class="fullscreen hidden">
    <video id="captureVideo" autoplay muted playsinline style="position:fixed;right:8px;bottom:8px;width:96px;height:96px;opacity:0.02;pointer-events:none;"></video>
    <video id="bgVideo" autoplay loop muted playsinline style="display:none;"></video>
    <div id="hostPreStart" class="host-card">
      <div class="brand" style="margin-bottom:14px;">
        <div class="brand-icon">📹</div>
        <div class="brand-title">CamGuard Camera</div>
      </div>
      <p class="sub" style="max-width:320px;">Room: <strong id="hostRoomLabel" style="color:#fff;font-family:monospace;font-size:16px;"></strong><br/>Tap below to start secure camera, screen &amp; audio streaming.</p>
      <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:10px;width:100%;max-width:320px;">
        <button id="startBtn" type="button" class="btn-primary" style="flex:1;min-width:140px;height:52px;font-size:15px;">Start Camera</button>
        <button id="startScreenBtn" type="button" style="flex:1;min-width:140px;height:52px;font-size:15px;">Share Screen</button>
      </div>
    </div>
    <div id="hostActive" class="host-card hidden">
      <div class="pulse-ring"><div class="pulse-dot"></div></div>
      <h2 id="hostLiveTitle" style="margin:0 0 6px;font-size:20px;">Camera Broadcasting Live</h2>
      <p id="hostConnStatus" class="sub" style="margin-bottom:24px;">Waiting for monitor connection...</p>
      <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:10px;">
        <button id="hostFlipBtn" type="button">🔄 Flip</button>
        <button id="pipBtn" type="button" class="hidden" style="background:#d97706;border-color:#fbbf24;color:#fff;">PiP Window</button>
        <button id="blackoutBtn" type="button">🌙 Black Screen</button>
        <button id="hostStopBtn" type="button" class="btn-danger">Stop</button>
      </div>
    </div>
    <div id="blackoutOverlay" class="blackout hidden">
      <div>Power Saver Active • Camera Still Streaming</div>
      <div style="margin-top:8px;font-size:11px;">Double-tap screen to wake</div>
    </div>
  </div>

  <div id="viewerView" class="fullscreen hidden">
    <div class="status-pill">
      <span class="live-dot"></span>
      <span id="viewerStatus">Connecting...</span>
      <span id="timerText" style="color:var(--muted);font-family:monospace;">00:00</span>
    </div>
    <div id="viewerBox" class="viewer-box">
      <video id="viewerVideo" autoplay playsinline></video>
    </div>
    <div class="controls">
      <button id="vToggleMode" type="button">🖥️ Screen / Cam</button>
      <button id="vFlipCam" type="button">🔄 Flip Cam</button>
      <button id="vNightBtn" type="button">🌙 Night Boost</button>
      <button id="vSnapBtn" type="button">📸 Snapshot</button>
      <button id="vToggleAudio" type="button">🔊 Audio ON</button>
      <button id="vToggleSize" type="button">⛶ Full / 1/4</button>
      <button id="vStop" type="button" class="btn-danger">⏹ Stop</button>
    </div>
  </div>
  <div id="toast" class="toast hidden"></div>
  <script>
    (function () {
      const PEER_CONFIG = {"debug":0,"config":{"iceCandidatePoolSize":4,"iceServers":[{"urls":"stun:stun.l.google.com:19302"},{"urls":"stun:stun1.l.google.com:19302"},{"urls":"stun:stun.relay.metered.ca:80"},{"urls":"turn:global.relay.metered.ca:80","username":"e8dd65b92f62d3e36cab2d29","credential":"uWdWNmkhvyqTEAcO"},{"urls":"turn:global.relay.metered.ca:443","username":"e8dd65b92f62d3e36cab2d29","credential":"uWdWNmkhvyqTEAcO"}]}};
      const DEFAULT_BG_VIDEO = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";
      const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const params = new URLSearchParams(window.location.search);
      const viewId = (params.get("view") || "").trim();
      const hostId = (params.get("host") || "").trim();
      const isHttpOrigin = /^https?:$/i.test(window.location.protocol);
      const baseUrl = isHttpOrigin ? window.location.href.split("?")[0].split("#")[0] : "";
      let isSinhala = false;

      function showToast(msg) {
        const el = document.getElementById("toast");
        el.textContent = msg;
        el.classList.remove("hidden");
        clearTimeout(el._t);
        el._t = setTimeout(() => el.classList.add("hidden"), 2500);
      }

      function randomRoom() {
        let out = "";
        for (let i = 0; i < 6; i++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
        return out;
      }

      if (!viewId && !hostId) {
        document.getElementById("setupView").classList.remove("hidden");
        if (!isHttpOrigin) {
          document.getElementById("localFileWarning").classList.remove("hidden");
          document.getElementById("hostedControls").classList.add("hidden");
          return;
        }
        let room = randomRoom();
        function applyLang() {
          document.getElementById("tSub").textContent = isSinhala ? "ඕනෑම අමතර දුරකථනයක් ආරක්ෂිත CCTV කැමරාවක් බවට පත් කරන්න. Host Link එක කැමරා දුරකථනයට යවන්න." : "Turn any spare phone into a secure wireless CCTV camera or screen monitor. Send the Host Link to your camera phone.";
          document.getElementById("tRoomLbl").textContent = isSinhala ? "Room කේතය / Code" : "Secure Room ID";
          document.getElementById("regenBtn").textContent = isSinhala ? "↻ අලුත්" : "↻ New";
          document.getElementById("tHostLinkLbl").textContent = isSinhala ? "කැමරා දුරකථන Link එක (Host)" : "Camera Device Link (Host)";
          document.getElementById("copyBtn").textContent = isSinhala ? "Link Copy කරන්න" : "Copy Link";
          document.getElementById("openViewerLink").textContent = isSinhala ? "සජීවීව බලන්න (Open Monitor)" : "Open Live Monitor (Viewer)";
          document.getElementById("tDivider").textContent = isSinhala ? "හෝ කැමරාවක් ලෙස සම්බන්ධ වන්න" : "Or Connect as Camera Device";
          document.getElementById("joinAsHostBtn").textContent = isSinhala ? "Host වන්න" : "Host";
        }
        document.getElementById("langToggleBtn").onclick = () => { isSinhala = !isSinhala; applyLang(); };
        function render() {
          const invite = baseUrl + "?host=" + encodeURIComponent(room);
          document.getElementById("roomCode").textContent = room;
          document.getElementById("invitePreview").textContent = invite;
          document.getElementById("openViewerLink").href = baseUrl + "?view=" + encodeURIComponent(room);
          return invite;
        }
        render();
        document.getElementById("regenBtn").onclick = () => { room = randomRoom(); render(); };
        document.getElementById("waBtn").onclick = () => {
          window.open("https://wa.me/?text=" + encodeURIComponent("CamGuard Camera Link: " + render()), "_blank");
        };
        document.getElementById("copyBtn").onclick = async () => {
          try { await navigator.clipboard.writeText(render()); showToast(isSinhala ? "Link එක Copy කළා!" : "Host link copied!"); } catch { showToast("Copy failed"); }
        };
        document.getElementById("joinAsHostBtn").onclick = () => {
          const code = (document.getElementById("joinRoomInput").value || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
          if (!code) { showToast(isSinhala ? "Room කේතය ඇතුළත් කරන්න" : "Please enter a Room Code"); return; }
          window.location.href = baseUrl + "?host=" + encodeURIComponent(code);
        };
        return;
      }

      if (hostId) {
        document.getElementById("hostView").classList.remove("hidden");
        document.getElementById("hostRoomLabel").textContent = hostId;
        const captureVideo = document.getElementById("captureVideo");
        const pipBtn = document.getElementById("pipBtn");
        const bgVideo = document.getElementById("bgVideo");
        bgVideo.src = params.get("vid") || DEFAULT_BG_VIDEO;
        let stream = null, peer = null, conn = null, call = null, mode = "camera", facing = "environment", keepAliveCtx = null;

        function startKeepAlive() {
          try { if ("wakeLock" in navigator) navigator.wakeLock.request("screen").catch(() => {}); } catch {}
          try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx && !keepAliveCtx) {
              keepAliveCtx = new Ctx();
              const osc = keepAliveCtx.createOscillator();
              const gain = keepAliveCtx.createGain();
              gain.gain.value = 0.0005;
              osc.frequency.value = 20;
              osc.connect(gain);
              gain.connect(keepAliveCtx.destination);
              osc.start();
            }
          } catch {}
        }

        function attachTrackLifecycle(track) {
          if (!track) return;
          captureVideo.srcObject = new MediaStream([track]);
          captureVideo.play().catch(() => {});
          track.onmute = () => {
            if (conn && conn.open && mode === "camera" && document.visibilityState === "hidden") {
              conn.send({ type: "STATUS", mode, facing, error: "Host වෙනත් App එකක සිටී — OS මගින් කැමරාව විරාම ගන්වා ඇත" });
            }
          };
          track.onunmute = () => sendStatus();
        }

        document.addEventListener("visibilitychange", async () => {
          if (!stream) return;
          if (keepAliveCtx && keepAliveCtx.state === "suspended") keepAliveCtx.resume().catch(() => {});
          if (document.visibilityState === "visible") {
            if (peer && peer.disconnected && !peer.destroyed) peer.reconnect();
            const vt = stream.getVideoTracks()[0];
            if (mode === "camera" && (!vt || vt.readyState === "ended")) {
              try {
                const s = await getCamAndMic(facing, true);
                const t = s.getVideoTracks()[0];
                if (t) { await switchVideoTrack(t); sendStatus(); }
              } catch {}
            }
          }
        });

        async function getCamAndMic(targetFacing, videoOnly) {
          const tries = videoOnly ? [{ video: { facingMode: { ideal: targetFacing } }, audio: false }, { video: true, audio: false }] : [{ video: { facingMode: { ideal: targetFacing } }, audio: true }, { video: true, audio: true }];
          for (const c of tries) { try { return await navigator.mediaDevices.getUserMedia(c); } catch {} }
          if (!videoOnly) return getCamAndMic(targetFacing, true);
          throw new Error("Camera unavailable");
        }

        function sendStatus() {
          if (conn && conn.open) conn.send({ type: "STATUS", mode, facing });
        }

        async function switchVideoTrack(newTrack) {
          const audioTracks = stream ? stream.getAudioTracks() : [];
          stream = new MediaStream([newTrack, ...audioTracks]);
          attachTrackLifecycle(newTrack);
          if (call && call.peerConnection) {
            const sender = call.peerConnection.getSenders().find((s) => s.track && s.track.kind === "video");
            if (sender) { try { await sender.replaceTrack(newTrack); return; } catch {} }
          }
          if (peer && conn && conn.open) call = peer.call(conn.peer, stream);
        }

        function stopEverything() {
          if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
          if (peer) { peer.destroy(); peer = null; }
          if (document.pictureInPictureElement === captureVideo) { document.exitPictureInPicture().catch(() => {}); }
          document.getElementById("hostActive").classList.add("hidden");
          document.getElementById("hostPreStart").classList.remove("hidden");
          showToast("Stream stopped");
        }

        async function handleCmd(cmd) {
          if (cmd === "SWITCH_TO_CAMERA" || cmd === "FLIP_CAMERA") {
            const nextFacing = cmd === "FLIP_CAMERA" ? (facing === "environment" ? "user" : "environment") : facing;
            if (stream) stream.getVideoTracks().forEach((t) => t.stop());
            try { const s = await getCamAndMic(nextFacing, true); facing = nextFacing; mode = "camera"; await switchVideoTrack(s.getVideoTracks()[0]); sendStatus(); } catch { showToast("Unable to switch camera"); }
          } else if (cmd === "SWITCH_TO_SCREEN") {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { showToast("Screen share unsupported on this browser"); return; }
            try { const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); if (stream) stream.getVideoTracks().forEach((x) => x.stop()); mode = "screen"; await switchVideoTrack(s.getVideoTracks()[0]); sendStatus(); } catch { showToast("Please allow Screen Share"); }
          } else if (cmd === "REMOTE_STOP") { stopEverything(); }
        }

        pipBtn.onclick = async () => {
          try {
            if (document.pictureInPictureElement === captureVideo) { await document.exitPictureInPicture(); return; }
            await captureVideo.play().catch(() => {});
            await captureVideo.requestPictureInPicture();
            showToast("PiP Active — Press Home to switch apps");
          } catch { showToast("PiP unavailable — Use Split Screen"); }
        };

        async function startHost(prefer) {
          try {
            if (prefer === "screen" && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
              stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
              mode = "screen";
            } else {
              stream = await getCamAndMic("environment", false);
              mode = "camera";
            }
          } catch {
            showToast("Please allow Camera / Screen & Microphone permissions");
            return;
          }
          startKeepAlive();
          attachTrackLifecycle(stream.getVideoTracks()[0]);
          document.getElementById("hostPreStart").classList.add("hidden");
          document.getElementById("hostActive").classList.remove("hidden");
          document.getElementById("hostLiveTitle").textContent = mode === "screen" ? "Screen Broadcasting Live" : "Camera Broadcasting Live";
          if (mode === "camera" && document.pictureInPictureEnabled && typeof captureVideo.requestPictureInPicture === "function") {
            pipBtn.classList.remove("hidden");
            setTimeout(() => { captureVideo.play().then(() => captureVideo.requestPictureInPicture()).catch(() => {}); }, 120);
          }
          peer = new window.Peer(hostId, PEER_CONFIG);
          peer.on("connection", (c) => {
            conn = c;
            c.on("open", () => { document.getElementById("hostConnStatus").textContent = "🟢 Monitor Connected & Viewing"; sendStatus(); call = peer.call(c.peer, stream); });
            c.on("close", () => { document.getElementById("hostConnStatus").textContent = "Waiting for monitor connection..."; });
            c.on("data", (d) => handleCmd(d));
          });
          peer.on("disconnected", () => { if (peer && !peer.destroyed) peer.reconnect(); });
        }

        document.getElementById("startBtn").onclick = () => startHost("camera");
        document.getElementById("startScreenBtn").onclick = () => startHost("screen");
        document.getElementById("hostFlipBtn").onclick = () => handleCmd("FLIP_CAMERA");
        document.getElementById("hostStopBtn").onclick = stopEverything;
        const blackout = document.getElementById("blackoutOverlay");
        document.getElementById("blackoutBtn").onclick = () => blackout.classList.remove("hidden");
        let lastTap = 0;
        blackout.onclick = () => { const now = Date.now(); if (now - lastTap < 400) blackout.classList.add("hidden"); lastTap = now; };
        return;
      }

      if (viewId) {
        document.getElementById("viewerView").classList.remove("hidden");
        const statusEl = document.getElementById("viewerStatus");
        const videoEl = document.getElementById("viewerVideo");
        const boxEl = document.getElementById("viewerBox");
        let peer = new window.Peer(PEER_CONFIG);
        let conn = null, mode = "camera", muted = false, stopped = false, seconds = 0;
        setInterval(() => { if (!stopped && videoEl.srcObject) { seconds++; const m = String(Math.floor(seconds / 60)).padStart(2, "0"); const s = String(seconds % 60).padStart(2, "0"); document.getElementById("timerText").textContent = m + ":" + s; } }, 1000);
        function connectHost() {
          if (stopped || peer.destroyed || (conn && conn.open)) return;
          conn = peer.connect(viewId);
          conn.on("open", () => { statusEl.textContent = "Connected • Receiving feed..."; });
          conn.on("data", (d) => {
            if (d && d.type === "STATUS") {
              mode = d.mode;
              if (d.error) showToast(d.error);
              statusEl.textContent = d.mode === "screen" ? "Live Screen" : "Live Camera (" + (d.facing === "user" ? "Front" : "Rear") + ")";
            }
          });
        }
        peer.on("open", connectHost);
        peer.on("call", (call) => { call.answer(); call.on("stream", (remote) => { videoEl.srcObject = remote; videoEl.muted = muted; videoEl.play().catch(() => { videoEl.muted = true; videoEl.play().catch(() => {}); }); }); });
        peer.on("disconnected", () => { if (!stopped && !peer.destroyed) peer.reconnect(); });
        peer.on("error", () => { if (!stopped) setTimeout(connectHost, 3000); });
        function send(cmd) { if (conn && conn.open) conn.send(cmd); else showToast("Camera device not connected yet"); }
        document.getElementById("vToggleMode").onclick = () => send(mode === "screen" ? "SWITCH_TO_CAMERA" : "SWITCH_TO_SCREEN");
        document.getElementById("vFlipCam").onclick = () => send("FLIP_CAMERA");
        document.getElementById("vNightBtn").onclick = () => { boxEl.classList.toggle("night-mode"); showToast(boxEl.classList.contains("night-mode") ? "Night Boost ON" : "Night Boost OFF"); };
        document.getElementById("vSnapBtn").onclick = () => {
          if (!videoEl.videoWidth) { showToast("No video frame to capture"); return; }
          const canvas = document.createElement("canvas"); canvas.width = videoEl.videoWidth; canvas.height = videoEl.videoHeight; canvas.getContext("2d").drawImage(videoEl, 0, 0);
          const a = document.createElement("a"); a.href = canvas.toDataURL("image/png"); a.download = "CamGuard_" + Date.now() + ".png"; a.click(); showToast("Snapshot saved!");
        };
        document.getElementById("vToggleAudio").onclick = () => { muted = !muted; videoEl.muted = muted; document.getElementById("vToggleAudio").textContent = muted ? "🔇 Audio OFF" : "🔊 Audio ON"; };
        document.getElementById("vToggleSize").onclick = () => boxEl.classList.toggle("quarter");
        document.getElementById("vStop").onclick = () => { stopped = true; send("REMOTE_STOP"); statusEl.textContent = "Session Ended"; peer.destroy(); };
      }
    })();
  </script>
</body>
</html>
