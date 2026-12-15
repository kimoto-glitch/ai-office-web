/* ────────────────────────────────────────────────────────────
   AI 비서실 웹 설정
   배포 후 아래 두 값만 채우면 바로 동작합니다.
   (앱 안 ⚙️ 설정에서 넣어도 되고, 그 값이 이 파일보다 우선합니다.)
   ──────────────────────────────────────────────────────────── */
window.AI_OFFICE_CONFIG = {
  // Render 에 배포한 릴레이 서버 주소 (끝에 / 없이)
  API_BASE: "",

  // Google Cloud Console → OAuth 클라이언트 ID
  GOOGLE_CLIENT_ID: "",

  OFFICE_NAME: "AI 비서실",
  USER_NAME: "김미소",

  // 자동 새로고침 주기 (ms). 회의가 돌고 있으면 더 자주 돕니다.
  POLL_INTERVAL_MS: 25000,
  MEETING_POLL_INTERVAL_MS: 8000,

  // 사진 첨부 압축 기준
  MAX_IMAGE_SIZE: 800,
  JPEG_QUALITY: 0.82,
};
