// MV3 Service Worker (type: "module" 권장)
// 우클릭 메뉴 생성 + URL 파싱 + OAuth + playlistItems.insert

const MENU_ID = 'add-to-yt-playlist';

// ====== 유틸: YouTube URL에서 videoId 추출 ======
function extractVideoIdFromUrl(input) {
  if (!input) return null;
  try {
    const matchUrl = String(input).match(/https?:\/\/[^\s"'<>]+/);
    const urlStr = matchUrl ? matchUrl[0] : String(input);
    const url = new URL(urlStr);

    // youtu.be/VIDEOID
    if (url.hostname.includes('youtu.be')) {
      return url.pathname.replace('/', '').split('?')[0] || null;
    }
    // youtube.com/watch?v=VIDEOID
    if (url.searchParams.has('v')) {
      return url.searchParams.get('v');
    }
    // shorts
    if (url.pathname.startsWith('/shorts/')) {
      const parts = url.pathname.split('/');
      return parts[2] || null;
    }
    // embed
    if (url.pathname.startsWith('/embed/')) {
      const parts = url.pathname.split('/');
      return parts[2] || null;
    }
    return null;
  } catch (e) {
    return null;
  }
}

async function getDefaultPlaylistIdOrOpenOptions() {
  const { defaultPlaylistId } = await chrome.storage.sync.get('defaultPlaylistId');
  if (!defaultPlaylistId) {
    chrome.runtime.openOptionsPage();
    notify('먼저 옵션에서 기본 플레이리스트를 선택해 주세요.');
    return null; // ★ throw 대신 null 반환
  }
  return defaultPlaylistId;
}


function isUserCancelError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('did not approve') || msg.includes('user did not authorize') || msg.includes('access_denied');
}

// ====== 전역 ======
const API_BASE = 'https://www.googleapis.com/youtube/v3';
let accessToken = null;

// ====== 컨텍스트 메뉴 생성 ======
// 기존 createMenus() 교체
async function createMenus() {
  // 1) 기존 메뉴 모두 제거 (없는 경우에도 에러 없이 통과)
  try {
    await chrome.contextMenus.removeAll();
  } catch (e) {
    // 일부 브라우저/버전에서 종종 reject가 나올 수 있으니 무시
    console.warn('removeAll warn:', e?.message);
  }

  // 2) 새로 생성
  chrome.contextMenus.create(
    {
      id: MENU_ID,
      title: '이 유튜브 영상을 내 플레이리스트에 추가',
      contexts: ['all']  // 어디서든 표시
    },
    () => {
      if (chrome.runtime.lastError) {
        console.warn('contextMenus.create error:', chrome.runtime.lastError.message);
      } else {
        console.log('context menu created:', MENU_ID);
      }
    }
  );
}


// 설치/업데이트/브라우저 시작/워커 기동 시 등록
chrome.runtime.onInstalled.addListener(() => { createMenus(); });
chrome.runtime.onStartup.addListener(() => { createMenus(); });
// 서비스워커가 깨어났을 때도 한 번 더 보장
createMenus();


// ====== 우클릭 핸들러 ======
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'add-to-yt-playlist') return;

  const candidate =
    info.linkUrl || info.selectionText || info.srcUrl ||
    (tab?.url && (tab.url.includes('youtube.com') || tab.url.includes('youtu.be')) ? tab.url : null);

  const videoId = extractVideoIdFromUrl(candidate);
  if (!videoId) return notify('유튜브 영상 URL을 찾지 못했어요.');

  try {
    await ensureAuth({ interactive: true });

    const playlistId = await getDefaultPlaylistIdOrOpenOptions();
    if (!playlistId) return; // ★ 미설정이면 여기서 끝

    // ★ 1회 재시도 로직 포함
    await addVideoToPlaylistSafe(playlistId, videoId);

    notify('✅ 플레이리스트에 추가되었습니다.');
  } catch (e) {
    if (e?.code === 'USER_CANCELED') {
      // 로그인 취소는 조용히 안내만
      notify('로그인이 취소되었어요. 다시 시도해 주세요.');
      return;
    }
    notify('추가 실패: ' + (e?.message || '알 수 없는 오류'));
    // 불필요한 스택 노이즈 줄이려면 아래 줄 주석 처리해도 됨
    console.error('[add-to-yt-playlist]', e);
  }
});



// ====== 알림 ======
function notify(message) {
  // notifications 권한이 없어도 콘솔로 대체
  if (chrome.notifications && chrome.notifications.create) {
    chrome.notifications.create(undefined, {
      type: 'basic',
      iconUrl: 'icon128.png',
      title: 'YouTube Playlist',
      message
    });
  } else {
    console.log('[YouTube Playlist]', message);
  }
}

// ====== OAuth ======
let tokenExpiry = 0;

async function ensureAuth({ interactive = true } = {}) {
  const now = Date.now();

  // 1) 메모리 캐시 확인
  if (accessToken && now < tokenExpiry - 5000) return;

  // 2) 스토리지 캐시 확인 (서비스 워커 재시작 후에도 유지)
  const stored = await chrome.storage.local.get(['accessToken', 'tokenExpiry']);
  if (stored.accessToken && now < (stored.tokenExpiry || 0) - 5000) {
    accessToken = stored.accessToken;
    tokenExpiry = stored.tokenExpiry;
    return;
  }

  // 3) 새 토큰 발급: silent 시도 → 실패 시 interactive
  const redirectUrl = chrome.identity.getRedirectURL();
  const { oauth2 } = chrome.runtime.getManifest();
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', oauth2.client_id);
  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set('redirect_uri', redirectUrl);
  authUrl.searchParams.set('scope', oauth2.scopes.join(' '));
  // prompt: 'consent' 제거 → 이미 동의한 경우 UI 없이 즉시 토큰 반환
  // (interactive: true여도 Google 세션+동의가 있으면 창이 뜨지 않음)

  try {
    const respUrl = await chrome.identity.launchWebAuthFlow({ url: authUrl.toString(), interactive });

    const hash = new URL(respUrl).hash.substring(1);
    const p = new URLSearchParams(hash);
    accessToken = p.get('access_token');
    const expiresInSec = Number(p.get('expires_in') || '3600');
    tokenExpiry = Date.now() + expiresInSec * 1000;
    if (!accessToken) throw new Error('OAuth 실패');

    // 토큰을 스토리지에 저장 (서비스 워커 종료 후에도 유지)
    await chrome.storage.local.set({ accessToken, tokenExpiry });
  } catch (e) {
    if (isUserCancelError(e)) {
      const err = new Error('사용자 취소'); err.code = 'USER_CANCELED'; throw err;
    }
    throw new Error('인증 오류: ' + (e?.message || e));
  }
}




// ====== 기본 플레이리스트 저장 확인 ======
async function ensureDefaultPlaylist() {
  const { defaultPlaylistId } = await chrome.storage.sync.get('defaultPlaylistId');
  if (defaultPlaylistId) return defaultPlaylistId;
  // 없으면 옵션 페이지 열고 에러
  chrome.runtime.openOptionsPage();
  throw new Error('옵션 페이지에서 기본 플레이리스트를 먼저 선택해 주세요.');
}

// ====== API 호출: playlistItems.insert ======
async function addVideoToPlaylistSafe(playlistId, videoId) {
  try {
    return await addVideoToPlaylist(playlistId, videoId);
  } catch (e) {
    // 401 같은 인증 문제면 토큰 리셋 → 재인증 → 1회 재시도
    const msg = String(e?.message || '');
    if (msg.includes('401') || msg.toLowerCase().includes('unauthorized')) {
      // 토큰 초기화 (메모리 + 스토리지)
      accessToken = null; tokenExpiry = 0;
      await chrome.storage.local.remove(['accessToken', 'tokenExpiry']);
      await ensureAuth({ interactive: true });
      return await addVideoToPlaylist(playlistId, videoId);
    }
    throw e;
  }
}

async function addVideoToPlaylist(playlistId, videoId) {
  const res = await fetch('https://www.googleapis.com/youtube/v3/playlistItems?part=snippet', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      snippet: {
        playlistId,
        resourceId: { kind: 'youtube#video', videoId }
      }
    })
  });

  if (!res.ok) {
    let detail = '';
    try { const j = await res.json(); detail = j?.error?.message || ''; } catch {}
    // WL(Watch Later) 등 시스템 리스트에 넣으려 하면 forbidden이 옵니다.
    if (res.status === 403 && /watch later|forbidden|playlistnotfound/i.test(detail)) {
      throw new Error('이 플레이리스트에는 API로 추가할 수 없어요. (WL 등 시스템 리스트)');
    }
    throw new Error(`${res.status} API 오류${detail ? `: ${detail}` : ''}`);
  }
  return res.json();
}

