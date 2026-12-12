# Screen & Camera Share / CamGuard Pro

දුරකථන දෙකක් අතර සජීවීව කැමරාව, ශබ්දය (Audio) සහ තිරය (Screen) බෙදාගැනීමට සහ දුරස්ථව පාලනය කිරීමට නිර්මාණය කළ යෙදුමකි.  
Real-time peer-to-peer WebRTC (PeerJS) and SSE/HTTP relay application for live camera, microphone audio, and screen sharing with remote viewer controls.

---

## 1. ප්‍රධාන විශේෂාංග (Key Features)

- **Auto Room Pairing:** ස්වයංක්‍රීයව අක්ෂර 6ක Room කේතයක් (`?host=...` / `?view=...`) නිර්මාණය වේ.
- **Direct WebRTC + Server Relay Fallback:** PeerJS හරහා සෘජු WebRTC සම්බන්ධතාවය සහ ජාල බාධා ඇති විට `server.ts` හරහා ස්වයංක්‍රීය SSE/HTTP JPEG + Audio relay ක්‍රියාත්මක වේ.
- **Remote Viewer Controls:** Viewer දුරකථනයෙන් Host දුරකථනයේ **Screen / Camera මාරු කිරීම**, **Selfie / Back Camera Flip**, **Audio ON/OFF**, **Full / 1/4 Screen**, සහ **Remote Stop** පාලනය කළ හැක.
- **Cross-Browser Mobile Support:** Android Chrome, Samsung Internet, Firefox, iOS Safari සහ legacy `getUserMedia` සඳහා සහය දක්වයි.
- **Background & Picture-in-Picture (PiP):** Browser එක තුළ කැමරාව භාවිතා කරන විට WakeLock, Silent Audio Keep-Alive, OS mute/unmute හඳුනාගැනීම, සහ **PiP Floating Window** මාදිලිය ඇතුළත් වේ.
- **Standalone HTML Export (`CamGuard Pro`):** AI Studio Google 403/404 ගැටලු නොමැතිව ඕනෑම Public HTTPS host එකක (Tiiny.host, Ship.page, Netlify Drop) ධාවනය කළ හැකි තනි `index.html` ගොනුවක් Download හෝ Copy කළ හැක.
  - ඇතුළත් අමතර පහසුකම්: **සිංහල / English toggle**, **Night Boost**, **Snapshot**, **Black Screen (double-tap to wake)**, **Live Timer**, **PiP Window**, සහ **Room Code මගින් සෘජු Host join**.
- **Flutter Android Foreground Service Project (`background_cam_app/`):** Browser එක සම්පූර්ණයෙන් minimize කළ විට හෝ තිරය lock කළ විට පවා Camera සහ Audio නොනවත්වා ධාවනය කිරීමට Android Foreground Service (`camera|microphone`) සහිත Flutter WebView ව්‍යාපෘතිය.

---

## 2. ගොනු ව්‍යුහය (Project Structure)

### Web Application (`/` & `src/`)
- `server.ts` — Express + Vite server (Port 3000), `/api/health`, `/api/relay/:roomId/*` SSE & media relay endpoints.
- `src/App.tsx` — Route switcher (`setup`, `host`, `viewer`, and `&direct=1` cross-origin mode).
- `src/components/SetupView.tsx` — Room code generator, WhatsApp/Messenger/SMS/Copy link sharing, Standalone `index.html` download & Copy HTML, Public HTTPS link config.
- `src/components/HostView.tsx` — Camera/Mic & Screen capture, Selfie/Back flip, PiP window toggle, WakeLock/Keep-Alive, WebRTC + Relay streaming.
- `src/components/ViewerView.tsx` — WebRTC + Relay viewer playback, audio unlock, remote command bar.
- `src/utils/shareSession.ts` — Room IDs, PeerJS ICE/STUN/TURN config, URL builders, camera track helpers.
- `src/utils/browserCompat.ts` — Browser capability detection, media fallbacks, PiP & background status helpers.
- `src/utils/relayProtocol.ts` — SSE/HTTP relay status, command validation, PCM Int16 <-> Float32 encoding.
- `src/utils/standaloneHtml.ts` — Self-contained `CamGuard Pro` single-file `index.html` generator.
- `src/utils/*.test.ts` — Automated unit test suite (`node:test`).

### Flutter Android Project (`background_cam_app/`)
- `background_cam_app/pubspec.yaml` — `flutter_inappwebview`, `flutter_foreground_task`, `permission_handler`.
- `background_cam_app/android/app/src/main/AndroidManifest.xml` — Camera, Microphone, WakeLock, Battery Optimization, සහ `foregroundServiceType="camera|microphone"` අවසර.
- `background_cam_app/lib/main.dart` — WebView + Foreground Service initialization.
- `background_cam_app/android/...` — Gradle (`compileSdk = 34`, `minSdk = 21`), `MainActivity.kt`, සහ themes/styles.

---

## 3. භාවිතා කරන ආකාරය (How to Use)

### ක්‍රමය A: Public HTTPS Link එකක් හරහා (Recommended for All Phones)
1. Setup තිරයේ **1. `index.html` Download** ඔබා ගොනුව බාගත කරන්න (එය දුරකථනයෙන් කෙලින්ම Open නොකරන්න).
2. Google Chrome හි **`https://tiiny.host`** (හෝ **`https://ship.page`** / **`https://app.netlify.com/drop`**) විවෘත කර Downloads ෆෝල්ඩරයේ ඇති `index.html` ගොනුව Upload කරන්න.
3. ලැබෙන **`https://...`** Link එක Copy කර Setup තිරයේ **3. Public HTTPS Link** කොටුවේ Paste කරන්න — නැතිනම් දුරකථන දෙකෙන්ම එම `https://...` Link එක කෙලින්ම විවෘත කරන්න.

### ක්‍රමය B: Host දුරකථනයේ වෙනත් App වෙත යාම (Background Behavior)
- **Screen Share:** `තිරය පෙන්වන්න (Start)` තෝරා Entire Screen ලබා දුන් පසු Home Button ඔබා ඕනෑම App එකකට යා හැක.
- **Camera (Browser):** Browser එක සම්පූර්ණයෙන් සැඟවූ විට Android/iOS OS මගින් කැමරාව විරාම ගන්වන බැවින් **PiP (වෙනත් App)** කවුළුව හෝ **Split Screen** භාවිතා කරන්න.
- **Camera (සම්පූර්ණ Background / Screen-Locked):**
  1. `background_cam_app/lib/main.dart` හි `https://YOUR_WEB_APP_URL` වෙනුවට ඔබගේ Public `https://...` Link එක යොදන්න.
  2. Flutter සහ Android SDK ස්ථාපිත පරිගණකයක `background_cam_app` ෆෝල්ඩරය තුළ පහත commands ධාවනය කර APK එක සාදා Host දුරකථනයේ Install කරන්න:
     ```bash
     flutter pub get
     flutter build apk --release
     ```

---

## 4. Development & Verification Commands

```bash
npm install          # Install Node dependencies
npm run dev          # Start Express + Vite dev server on port 3000
npm run lint         # Run TypeScript check (tsc --noEmit)
npm run build        # Build production Vite bundle to dist/
npx --yes tsx --test src/utils/shareSession.test.ts src/utils/relayProtocol.test.ts src/utils/browserCompat.test.ts src/utils/standaloneHtml.test.ts
```
